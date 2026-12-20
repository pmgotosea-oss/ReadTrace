/**
 * 插件入口。
 *
 * 第一阶段目标：不开 API Key 也能在 Obsidian 里完整验证
 * 「书架 → 笔记生成 → 书架 Base → 划线面板」全流程。
 *
 * 同步引擎不在本阶段范围内。这里只有「把数据源的一次快照落成文件」，
 * 没有定时、没有增量、没有冲突解决。
 */

import { Notice, Plugin, requireApiVersion, TFile, WorkspaceLeaf } from 'obsidian';
import { DEFAULT_RENDER_OPTIONS, renderBookNote } from './render/bookNote';
import { buildViewModel, queryBookshelf } from './render/model';
import type { BookCard, ShelfFilter, ShelfSort, ViewModel } from './render/model';
import { safeFileName } from './render/escape';
import { deriveCardTitle, renderCard, resolveCardName, DEFAULT_CARDS_FOLDER } from './render/card';
import type { RefSource, RefTarget } from './render/refs';
import type { BookPayload } from './types';
import { DemoDataSource } from './source/demo';
import { FileDataSource } from './source/fileSource';
import { DataSourceError, UnconfiguredDataSource } from './source/types';
import type { DataSource, AuthStatus } from './source/types';
import { DEFAULT_SETTINGS, normalizeSettings } from './settings';
import type { ReadTraceSettings } from './settings';
import { ReadTraceSettingTab } from './settingTab';
import { buildShelfBase } from './vault/baseFile';
import { buildUserNoteShell, ensureFolder, hashOf, writeBook, writeTextIfChanged } from './vault/io';
import type { WriteResult } from './vault/io';
import {
	EMPTY_STORE,
	handledCount,
	isStarred,
	markHandled,
	normalizeStore,
	starredIds,
	toggleStar,
} from './vault/marks';
import type { MarkStore } from './vault/marks';
import { HighlightPanelView, VIEW_TYPE_HIGHLIGHT_PANEL } from './view/HighlightPanelView';
import { ShelfView, VIEW_TYPE_SHELF } from './view/ShelfView';

interface PersistedData {
	settings: ReadTraceSettings;
	/** bookId → 已落盘的渲染哈希 */
	hashes: Record<string, string>;
	/** 本地收藏与处理状态，不随库同步 */
	marks: MarkStore;
}

const EMPTY_DATA: PersistedData = { settings: DEFAULT_SETTINGS, hashes: {}, marks: EMPTY_STORE };

export default class ReadTracePlugin extends Plugin {
	settings: ReadTraceSettings = DEFAULT_SETTINGS;
	/** Obsidian 实际运行版本，用于 Bases 视图降级判定 */
	appVersion = '0.0.0';
	private hashes: Record<string, string> = {};
	private marks: MarkStore = EMPTY_STORE;
	private dataSource: DataSource = new UnconfiguredDataSource();
	private cachedModel: ViewModel | null = null;
	private syncing = false;

	async onload(): Promise<void> {
		this.appVersion = detectAppVersion();

		await this.loadSettings();

		this.registerView(VIEW_TYPE_SHELF, (leaf: WorkspaceLeaf) => new ShelfView(leaf, this));
		this.registerView(
			VIEW_TYPE_HIGHLIGHT_PANEL,
			(leaf: WorkspaceLeaf) => new HighlightPanelView(leaf, this),
		);

		this.addRibbonIcon('book-open', '读痕 · 书架', () => {
			void this.activateView(VIEW_TYPE_SHELF);
		});

		this.addCommand({
			id: 'open-shelf',
			name: '打开书架',
			callback: () => void this.activateView(VIEW_TYPE_SHELF),
		});

		this.addCommand({
			id: 'open-highlight-panel',
			name: '打开划线面板',
			callback: () => void this.activateView(VIEW_TYPE_HIGHLIGHT_PANEL),
		});

		this.addCommand({
			id: 'generate-notes',
			name: '生成读书笔记',
			callback: () => void this.generateAll(false),
		});

		this.addCommand({
			id: 'preview-notes',
			name: '预览读书笔记变更（不写入）',
			callback: () => void this.generateAll(true),
		});

		this.addCommand({
			id: 'rebuild-base',
			name: '重建书架文件',
			callback: async () => {
				await this.rebuildBase();
				new Notice('书架文件已重建');
			},
		});

		this.addSettingTab(new ReadTraceSettingTab(this.app, this));
	}

	onunload(): void {
		// 视图由 Obsidian 回收，不主动 detach —— 重新加载插件时能恢复上次的布局
	}

	/* ───────────── 设置与密钥 ───────────── */

	async loadSettings(): Promise<void> {
		const raw = await this.loadData();
		const data: PersistedData = {
			settings: normalizeSettings(raw?.settings),
			hashes: (raw?.hashes ?? {}) as Record<string, string>,
			marks: normalizeStore(raw?.marks),
		};
		this.settings = data.settings;
		this.hashes = data.hashes;
		this.marks = data.marks;
		this.refreshDataSource();
	}

	async saveSettings(): Promise<void> {
		await this.saveData({
			settings: this.settings,
			hashes: this.hashes,
			marks: this.marks,
		} satisfies PersistedData);
	}

	/**
	 * 按当前设置重建数据源实例。
	 *
	 * 三种来源，不存在「直连网关」—— 插件不持有凭据。
	 */
	refreshDataSource(): void {
		const kind = this.settings.dataSource;
		if (kind === 'demo') {
			this.dataSource = new DemoDataSource();
		} else if (kind === 'file') {
			this.dataSource = new FileDataSource(this.app.vault, this.settings.exportFilePath);
		} else {
			this.dataSource = new UnconfiguredDataSource();
		}
		this.cachedModel = null;
	}

	/**
	 * 数据源当前的警告列表。
	 *
	 * FileDataSource 会在加载时收集两类问题：文件自带的（写入方记的）
	 * 与校验发现的（如某条划线缺 bookmarkId）。设置页展示它们，
	 * 否则用户只会看到「笔记少了」而不知道原因。
	 *
	 * 警告只在 load() 之后才有内容，而设置页打开时不会自动 load()。
	 * 因此先探一次状态，失败也照常返回 —— 设置页要的是「能不能用」，
	 * 不是把错误抛给用户看。
	 */
	async getDataSourceWarnings(): Promise<string[]> {
		try {
			await this.dataSource.authStatus();
		} catch {
			// 状态探测失败时仍返回已有警告
		}
		const src = this.dataSource as { getWarnings?: () => string[] };
		return src.getWarnings?.() ?? [];
	}

	/** 数据源认证状态。设置页「检查导出文件」用 */
	async dataSourceAuthStatus(): Promise<AuthStatus> {
		return this.dataSource.authStatus();
	}

	/** 当前数据源的展示名，供书架视图与设置页回显 */
	get dataSourceName(): string {
		return this.dataSource.displayName;
	}

	/* ───────────── 数据 ───────────── */

	/** 拉取全量书架并构建视图模型，结果缓存到下次数据源变化 */
	async getViewModel(force = false): Promise<ViewModel> {
		if (this.cachedModel && !force) return this.cachedModel;

		const items = await this.dataSource.shelf();
		const payloads: BookPayload[] = [];
		for (const item of items) {
			payloads.push(await this.dataSource.book(item.bookId));
		}

		const synced = new Set(Object.keys(this.hashes));
		this.cachedModel = buildViewModel(payloads, synced);
		return this.cachedModel;
	}

	/** 书架查询：筛选 + 排序 */
	async queryBooks(
		filter: ShelfFilter,
		sort: ShelfSort,
	): Promise<{ cards: BookCard[]; model: ViewModel }> {
		const model = await this.getViewModel();
		const cards = queryBookshelf(model.books, filter, sort, model.progressByBookId);
		return { cards, model };
	}

	/* ───────────── 生成与写入 ───────────── */

	/** 单本书的双文件路径 */
	private pathsFor(title: string, bookId: string): { generated: string; userNote: string } {
		const folder = this.settings.booksFolder;
		const base = safeFileName(title);
		// 同名书用 bookId 后缀消歧，避免覆盖另一本书
		const suffix = this.hasNameConflict(base, bookId) ? ` (${bookId.slice(-6)})` : '';
		const name = `${base}${suffix}`;
		return {
			generated: `${folder}/${name}.md`,
			userNote: `${folder}/${name} - 读书笔记.md`,
		};
	}

	/**
	 * 判断同名生成层文件是否属于另一本书。
	 *
	 * 以文件 frontmatter 里的 weread_id 为准，而不是靠本地索引 ——
	 * 索引可能因为换设备、被清空而失效，误判会把两本书写进同一个文件。
	 */
	private hasNameConflict(base: string, bookId: string): boolean {
		const path = `${this.settings.booksFolder}/${base}.md`;
		const file = this.app.vault.getFileByPath(path);
		if (!file) return false;
		const existingId = this.bookIdOfFile(file);
		// 读不到 weread_id 的同名文件一律视为冲突，宁可加后缀也不覆盖
		return existingId !== bookId;
	}

	/**
	 * 生成全部读书笔记。
	 *
	 * @param dryRun 只报告变更，不落盘
	 */
	async generateAll(dryRun: boolean): Promise<WriteResult[]> {
		if (this.syncing) {
			new Notice('正在生成中，请稍候');
			return [];
		}
		this.syncing = true;

		try {
			const status = await this.dataSource.authStatus();
			if (!status.configured) {
				new Notice(status.reason ?? '数据源未配置');
				return [];
			}

			await ensureFolder(this.app.vault, this.settings.booksFolder);

			const items = await this.dataSource.shelf();
			const results: WriteResult[] = [];
			let created = 0;
			let updated = 0;
			let skipped = 0;
			let userModified = 0;

			for (const item of items) {
				const payload = await this.dataSource.book(item.bookId);
				if (this.settings.includeExtendedMeta) {
					try {
						payload.meta = await this.dataSource.bookMeta(item.bookId);
					} catch (e) {
						// 扩展元数据拿不到不影响主流程
						if (!(e instanceof DataSourceError && e.code === 'not-found')) throw e;
					}
				}

				const { generated, userNote } = this.pathsFor(item.title, item.bookId);

				const rendered = renderBookNote(payload, {
					...DEFAULT_RENDER_OPTIONS,
					theme: this.settings.theme,
					stripImagePlaceholders: this.settings.stripImagePlaceholders,
					includeExtendedMeta: this.settings.includeExtendedMeta,
					noteLink: this.settings.createUserNotes ? `[[${baseName(userNote)}]]` : undefined,
				});

				const shell = this.settings.createUserNotes
					? buildUserNoteShell(item.title, baseName(generated))
					: '';

				const r = await writeBook(
					this.app.vault,
					{
						generatedPath: generated,
						userNotePath: userNote,
						rendered,
						shell,
						knownHash: this.hashes[item.bookId],
						skipUserNote: !this.settings.createUserNotes,
					},
					dryRun,
				);

				if (!dryRun) this.hashes[item.bookId] = r.hash;

				results.push(r.generated);
				if (this.settings.createUserNotes) results.push(r.userNote);

				for (const w of [r.generated, r.userNote]) {
					if (w.action === 'created') created++;
					else if (w.action === 'updated') updated++;
					else if (w.action === 'skipped') skipped++;
					else if (w.action === 'would-create') created++;
					else if (w.action === 'would-update') updated++;
					if (w.userModified) userModified++;
				}
			}

			if (!dryRun) {
				await this.saveSettings();
				await this.rebuildBase();
				this.cachedModel = null;
			}

			this.report(created, updated, skipped, userModified, dryRun);
			return results;
		} catch (e) {
			const msg = e instanceof Error ? e.message : String(e);
			new Notice(`生成失败：${msg}`, 8000);
			console.error('[读痕] 生成失败', e);
			return [];
		} finally {
			this.syncing = false;
		}
	}

	private report(
		created: number,
		updated: number,
		skipped: number,
		userModified: number,
		dryRun: boolean,
	): void {
		const verb = dryRun ? '预览' : '完成';
		const parts = [`新增 ${created}`, `更新 ${updated}`, `未变 ${skipped}`];
		if (userModified > 0) {
			parts.push(`⚠ ${userModified} 个生成层文件含你的手写内容，覆盖会丢失`);
		}
		new Notice(`读痕${verb}：${parts.join(' · ')}`, userModified > 0 ? 10000 : 5000);
	}

	/** 生成或更新书架 .base 文件 */
	async rebuildBase(): Promise<void> {
		const content = buildShelfBase({
			folder: this.settings.booksFolder,
			appVersion: this.appVersion,
			density: this.settings.density,
		});
		const dir = this.settings.baseFilePath.split('/').slice(0, -1).join('/');
		if (dir) await ensureFolder(this.app.vault, dir);
		await writeTextIfChanged(this.app.vault, this.settings.baseFilePath, content);
	}

	/* ───────────── 本地状态：收藏 / 已处理 ───────────── */

	/**
	 * 状态存在插件 data.json，不写进任何笔记文件。
	 *
	 * 原因见 vault/marks.ts 头注释：写进生成层会被下次同步冲掉，
	 * 也会破坏幂等（每次同步都为一个本地字段重写文件）。
	 */
	getMarks(): MarkStore {
		return this.marks;
	}

	isStarred(bookId: string, blockId: string): boolean {
		return isStarred(this.marks, bookId, blockId);
	}

	starredIds(bookId: string): string[] {
		return starredIds(this.marks, bookId);
	}

	handledCount(bookId: string): number {
		return handledCount(this.marks, bookId);
	}

	async toggleStar(bookId: string, blockId: string): Promise<boolean> {
		const next = toggleStar(this.marks, bookId, blockId, Date.now());
		const nowStarred = next[bookId]?.[blockId]?.starredAt !== undefined;
		// 状态没实际变化就不写盘，避免无谓触发云盘同步
		if (next !== this.marks) {
			this.marks = next;
			await this.saveSettings();
		}
		return nowStarred;
	}

	async markHandled(bookId: string, blockId: string): Promise<void> {
		const next = markHandled(this.marks, bookId, blockId, Date.now());
		if (next === this.marks) return;
		this.marks = next;
		await this.saveSettings();
	}

	/* ───────────── 提升为永久笔记 ───────────── */

	/**
	 * 把一条划线或想法提升为 `划线卡片/` 下的永久笔记。
	 *
	 * 已存在同名文件时**追加序号另建**，绝不覆盖 ——
	 * 那个文件是用户写过东西的地方，插件无权动它。
	 *
	 * @param bookId 来源书籍 ID，由调用方显式传入
	 * @returns 新建的文件路径；失败返回 null
	 */
	async promoteToCard(
		bookId: string,
		source: RefSource,
		target: RefTarget,
		title?: string,
	): Promise<{ path: string } | null> {
		const folder = this.settings.cardsFolder.trim() || DEFAULT_CARDS_FOLDER;
		try {
			await ensureFolder(this.app.vault, folder);

			const existing = new Set<string>();
			for (const f of this.app.vault.getMarkdownFiles()) {
				if (f.parent?.path === folder || f.path.startsWith(`${folder}/`)) {
					existing.add(f.basename);
				}
			}

			const finalTitle = (title ?? '').trim() || deriveCardTitle(source.text);
			const name = resolveCardName(finalTitle, existing);
			const path = `${folder}/${name}.md`;

			// 双保险：resolveCardName 已避开同名，这里再核一次实际路径
			if (this.app.vault.getFileByPath(path)) {
				new Notice('目标文件已存在，为避免覆盖已取消');
				return null;
			}

			const now = new Date();
			const dateStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(
				now.getDate(),
			).padStart(2, '0')}`;

			const content = renderCard({ source, target, title: finalTitle }, dateStr);
			await this.app.vault.create(path, content);

			// 提升过就算处理过
			await this.markHandled(bookId, target.blockId);

			return { path };
		} catch (e) {
			const msg = e instanceof Error ? e.message : String(e);
			new Notice(`创建失败：${msg}`, 6000);
			console.error('[读痕] 提升为永久笔记失败', e);
			return null;
		}
	}

	/* ───────────── 视图 ───────────── */

	async activateView(viewType: string): Promise<void> {
		const existing = this.app.workspace.getLeavesOfType(viewType);
		if (existing.length > 0) {
			await this.app.workspace.revealLeaf(existing[0]);
			return;
		}

		const leaf =
			viewType === VIEW_TYPE_HIGHLIGHT_PANEL
				? this.app.workspace.getRightLeaf(false)
				: this.app.workspace.getLeaf('tab');

		if (!leaf) return;
		await leaf.setViewState({ type: viewType, active: true });
		await this.app.workspace.revealLeaf(leaf);
	}

	/**
	 * 书架视图外观（默认视图 / 密度档位）在设置页改动后，让已打开的书架视图重绘。
	 *
	 * 设置页改的是持久化数据，视图自己不会知道。不加这个方法的话，
	 * 用户改完设置要手动关掉重开书架才生效 —— 看起来像设置没保存。
	 */
	async refreshShelfView(): Promise<void> {
		for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_SHELF)) {
			const view = leaf.view as { refresh?: () => Promise<void> };
			await view.refresh?.();
		}
	}

	/** 当前活动笔记是否为生成层文件，是则返回其 bookId */
	getActiveBookId(): string | null {
		const file = this.app.workspace.getActiveFile();
		if (!file) return null;
		return this.bookIdOfFile(file);
	}

	/** 从文件 frontmatter 读出 weread_id */
	bookIdOfFile(file: TFile): string | null {
		const cache = this.app.metadataCache.getFileCache(file);
		const fm = cache?.frontmatter as Record<string, unknown> | undefined;
		if (!fm || fm.type !== 'weread-book') return null;
		const id = fm.weread_id;
		return id === undefined || id === null ? null : String(id);
	}

	/** 取单本书的完整数据包 */
	async getPayload(bookId: string): Promise<BookPayload | null> {
		try {
			return await this.dataSource.book(bookId);
		} catch {
			return null;
		}
	}

	/** 生成层文件的渲染哈希（用于划线面板判断是否需要重新渲染） */
	hashOfBook(bookId: string): string | undefined {
		return this.hashes[bookId];
	}
}

/** 从路径取文件名（不含扩展名） */
function baseName(path: string): string {
	const name = path.split('/').pop() ?? path;
	return name.replace(/\.md$/, '');
}

/**
 * 探测 Obsidian 运行版本。
 *
 * Obsidian 没有公开「取版本号」的 API。requireApiVersion 是官方特性检测入口，
 * 用二分法逼近可用版本号，10 次调用即可精确到修订号。
 */
function detectAppVersion(): string {
	// requireApiVersion 按 API 版本判定，与应用版本同步发布
	const probes = ['2.0.0', '1.16.0', '1.15.0', '1.14.0', '1.13.0', '1.12.0', '1.11.0', '1.10.0', '1.9.0'];
	for (const v of probes) {
		if (requireApiVersion(v)) {
			// 该大版本区间内再做一次细探
			const [major, minor] = v.split('.').map(Number);
			for (let patch = 9; patch >= 0; patch--) {
				const candidate = `${major}.${minor}.${patch}`;
				if (requireApiVersion(candidate)) return candidate;
			}
			return v;
		}
	}
	return '1.9.0';
}

export { hashOf };
