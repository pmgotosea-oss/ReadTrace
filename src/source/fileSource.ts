/**
 * 文件数据源：读库内的 JSON 数据文件。
 *
 * ── 为什么不直接连微信读书 ──
 * 插件不发任何网络请求、不持有任何凭据。数据由外部写进库内文件，插件只读它。
 * 这带来两个好处：
 * 1. 不需要处理鉴权、限流、重试 —— 这些全在写入方那边。
 * 2. 上游接口改字段名时，改的是写入方，插件不用发版。
 *
 * ── 本文件不做字段名映射 ──
 * 看到 `recordReadingTime` 这类上游字段名不该出现在这里 ——
 * 写入方按 `exportSchema.ts` 的契约写，插件只认契约。
 *
 * ── 为什么需要合并 ──
 * 实测 25 本有笔记的书里有 6 本不在书架上（书被移出书架，笔记还在）。
 * 书架快照与笔记详情是两段独立数据，shelf() 必须把两者并起来，
 * 否则那 6 本书的笔记会被静默丢掉。
 */

import { normalizePath } from 'obsidian';
import type { Vault } from 'obsidian';
import type {
	BookMeta,
	BookPayload,
	BookProgress,
	Fingerprint,
	NotebookEntry,
	ShelfItem,
} from '../types';
import type { AuthStatus, Cursor, DataSource, Paged } from './types';
import { DataSourceError } from './types';
import { EXPORT_SCHEMA_VERSION, validateExportFile } from './exportSchema';
import type { ExportBook, ExportFile } from './exportSchema';

/** 读文件所需的最少 vault 能力。窄接口便于测试替身实现。 */
export interface FileSourceVault {
	getFileByPath(path: string): { path: string } | null;
	read(file: { path: string }): Promise<string>;
}

export class FileDataSource implements DataSource {
	readonly id = 'file';
	readonly displayName = '数据文件';

	private vault: FileSourceVault;
	private path: string;

	/** 解析后的数据文件。null 表示尚未加载或加载失败 */
	private cache: ExportFile | null = null;
	/** 加载时收集的警告（文件自带的在前，校验发现的追加在后） */
	private warnings: string[] = [];
	/** 按 bookId 索引的笔记详情 */
	private byId = new Map<string, ExportBook>();

	constructor(vault: Vault | FileSourceVault, path: string) {
		this.vault = vault as FileSourceVault;
		this.path = path;
	}

	/** 数据文件路径（vault 内相对路径） */
	get filePath(): string {
		return this.path;
	}

	/** 最近一次加载收集到的警告 */
	getWarnings(): string[] {
		return [...this.warnings];
	}

	/**
	 * 加载并缓存数据文件。
	 *
	 * 每次调用都重新读盘 —— 文件可能刚被外部改过，
	 * 缓存会让用户「明明改了文件却没变化」。
	 */
	private async load(): Promise<ExportFile> {
		if (!this.path.trim()) {
			throw new DataSourceError('not-configured', '尚未配置数据文件路径');
		}

		const normalized = normalizePath(this.path);
		const file = this.vault.getFileByPath(normalized);
		if (!file) {
			throw new DataSourceError('not-found', `找不到数据文件：${normalized}`);
		}

		let text: string;
		try {
			text = await this.vault.read(file);
		} catch (e) {
			throw new DataSourceError(
				'network',
				`读取 ${normalized} 失败：${e instanceof Error ? e.message : String(e)}`,
				true,
			);
		}

		let raw: unknown;
		try {
			raw = JSON.parse(text);
		} catch (e) {
			throw new DataSourceError(
				'schema-changed',
				`${normalized} 不是合法 JSON：${e instanceof Error ? e.message : String(e)}`,
			);
		}

		let validated: { file: ExportFile; warnings: string[] };
		try {
			validated = validateExportFile(raw);
		} catch (e) {
			if (e instanceof Error && e.name === 'ExportValidationError') {
				const detail = (e as { path?: string }).path ? `（位置 ${(e as { path?: string }).path}）` : '';
				throw new DataSourceError('schema-changed', `${normalized} 格式无法识别${detail}：${e.message}`);
			}
			throw new DataSourceError('unknown', `校验 ${normalized} 时出错：${String(e)}`);
		}

		this.cache = validated.file;
		// 文件自带的警告在前（它们更接近问题源头），校验发现的追加在后
		this.warnings = [...(validated.file.warnings ?? []), ...validated.warnings];
		this.byId.clear();
		for (const b of validated.file.books) this.byId.set(b.bookId, b);
		return validated.file;
	}

	async authStatus(): Promise<AuthStatus> {
		if (!this.path.trim()) {
			return { configured: false, valid: false, reason: '尚未配置数据文件路径' };
		}
		try {
			const file = await this.load();
			return {
				configured: true,
				valid: true,
				account: {
					shelfCount: file.shelf.books.length + file.shelf.albums.length,
					notebookCount: file.books.length,
				},
				reason: this.warnings.length > 0 ? `${this.warnings.length} 条警告` : undefined,
			};
		} catch (e) {
			return {
				configured: true,
				valid: false,
				reason: e instanceof Error ? e.message : String(e),
			};
		}
	}

	/**
	 * 书架快照。
	 *
	 * 合并三处来源：
	 * 1. shelf.books / shelf.albums / shelf.articleCollection —— 书架上实际有的
	 * 2. books[].item —— 有笔记但**不在书架上**的书
	 *
	 * 第 2 项是实测得出的必需行为：25 本有笔记的书里 6 本不在书架上。
	 * 书架上已有的条目优先，避免用笔记详情里的旧字段覆盖书架快照。
	 */
	async shelf(): Promise<ShelfItem[]> {
		const file = await this.load();
		const out: ShelfItem[] = [];
		const seen = new Set<string>();

		const push = (item: ShelfItem): void => {
			if (seen.has(item.bookId)) return;
			seen.add(item.bookId);
			out.push({ ...item });
		};

		for (const b of file.shelf.books) push(b);
		for (const a of file.shelf.albums) push(a);
		if (file.shelf.articleCollection) push(file.shelf.articleCollection);

		// 补上「有笔记但不在书架上」的书
		for (const b of file.books) {
			if (!seen.has(b.bookId)) push(b.item);
		}

		return out;
	}

	/** 笔记概览。游标分页与演示数据源保持同一套语义。 */
	async notebooks(cursor?: Cursor): Promise<Paged<NotebookEntry>> {
		const file = await this.load();
		const entries = file.books
			.map((b) => b.notebook)
			.filter((n): n is NotebookEntry => n !== undefined)
			.sort((a, b) => b.sort - a.sort);

		const PAGE = 20;
		const start = cursor?.lastSort
			? entries.findIndex((e) => e.sort < cursor.lastSort!)
			: 0;
		const from = start < 0 ? entries.length : start;
		const page = entries.slice(from, from + PAGE);
		const hasMore = from + PAGE < entries.length;
		const last = page[page.length - 1];

		return {
			items: page.map((e) => ({ ...e })),
			cursor: { lastSort: last?.sort, hasMore },
		};
	}

	async book(bookId: string): Promise<BookPayload> {
		const file = await this.load();
		const b = this.byId.get(bookId);
		if (!b) {
			// 书架上有但没有笔记详情的书：返回一个空 payload，
			// 这样书架视图仍能展示它，笔记生成时产出「还没有划线与想法」
			const item = findShelfItem(file, bookId);
			if (!item) {
				throw new DataSourceError('not-found', `数据文件中不存在书籍 ${bookId}`);
			}
			return {
				item: { ...item },
				chapters: [],
				highlights: [],
				thoughts: [],
			};
		}

		// 书架快照里的条目可能比笔记详情里的新（写入方可能只刷新了书架）
		const shelfItem = findShelfItem(file, bookId) ?? b.item;

		return {
			item: { ...shelfItem },
			meta: b.meta ? { ...b.meta } : undefined,
			progress: b.progress ? { ...b.progress } : undefined,
			chapters: b.chapters.map((c) => ({ ...c })),
			highlights: b.highlights.map((h) => ({ ...h })),
			thoughts: b.thoughts.map((t) => ({ ...t })),
			notebook: b.notebook ? { ...b.notebook } : undefined,
		};
	}

	async bookMeta(bookId: string): Promise<BookMeta> {
		const file = await this.load();
		const b = this.byId.get(bookId);
		if (!b?.meta) {
			throw new DataSourceError('not-found', `数据文件中没有书籍 ${bookId} 的扩展信息`);
		}
		void file;
		return { ...b.meta };
	}

	async progress(bookId: string): Promise<BookProgress> {
		await this.load();
		const b = this.byId.get(bookId);
		if (!b?.progress) {
			throw new DataSourceError('not-found', `数据文件中没有书籍 ${bookId} 的阅读进度`);
		}
		return { ...b.progress };
	}

	/**
	 * 由概览条目算指纹。
	 *
	 * ── 为什么不用缓存里的 progress ──
	 * 这是 DataSource 接口里**唯一的同步方法**，无法 `await load()`，
	 * 而 `byId` 只有 load() 之后才有内容 —— 早先的实现在这里查缓存，
	 * 导致 progress 恒为 undefined，指纹少一个字段，增量判定会漏判。
	 *
	 * 改用 `entry.readingProgress`：概览条目自带这个字段，
	 * 实测与 `/book/getprogress` 的 progress 24/25 一致
	 * （唯一不一致的那本是 getprogress 本身返回 null）。
	 * 不依赖加载状态，同步方法也就名副其实。
	 */
	fingerprintOf(entry: NotebookEntry, item?: ShelfItem): Fingerprint {
		return {
			bookId: entry.bookId,
			noteCount: entry.noteCount,
			reviewCount: entry.reviewCount,
			bookmarkCount: entry.bookmarkCount,
			sort: entry.sort,
			readUpdateTime: item?.readUpdateTime,
			finished: item?.finished ?? false,
			progress: entry.readingProgress,
		};
	}

	/** 本插件支持的数据格式版本，供设置页与排错展示 */
	static get supportedSchemaVersion(): number {
		return EXPORT_SCHEMA_VERSION;
	}
}

/** 在书架快照里找条目 */
function findShelfItem(file: ExportFile, bookId: string): ShelfItem | undefined {
	for (const b of file.shelf.books) if (b.bookId === bookId) return b;
	for (const a of file.shelf.albums) if (a.bookId === bookId) return a;
	if (file.shelf.articleCollection?.bookId === bookId) return file.shelf.articleCollection;
	return undefined;
}
