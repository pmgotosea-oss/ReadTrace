/**
 * 划线面板。
 *
 * 跟随当前笔记：打开《三体.md》时自动显示这本书的划线，按章节分组。
 *
 * 每条划线提供四个动作，构成「读到 → 用起来 → 长成自己的」完整链路：
 *   复制   → 拿到引用，粘到别处
 *   插入   → 直接落在当前光标处
 *   收藏   → 本地标记，稍后集中处理
 *   提升   → 变成永久笔记（唯一能长成知识资产的动作）
 *
 * ── block ID 的硬规则 ──
 * 插入到用户文件时**绝不输出 `^blockId` 行**。生成层已经声明了这些 ID，
 * 在用户文件里重复声明会让引用在两个文件间随机解析。
 * 详见 render/refs.ts 头注释。
 */

import { ItemView, MarkdownView, Notice, WorkspaceLeaf, setIcon } from 'obsidian';
import type ReadTracePlugin from '../main';
import type { BookPayload, Highlight, Thought } from '../types';
import { highlightBlockId, thoughtBlockId } from '../render/blockId';
import { cleanMarkText, formatDate } from '../render/escape';
import {
	buildCalloutRef,
	buildPlainQuote,
	buildRefLink,
	withBreathingRoom,
} from '../render/refs';
import type { RefSource, RefTarget } from '../render/refs';

/** 面板里的一条条目：划线，或一条孤立想法 */
interface Entry {
	kind: 'highlight' | 'thought';
	/** 稳定 block ID（不含 ^） */
	blockId: string;
	/** 原文，已清洗 */
	text: string;
	/** 关联的想法（仅划线条目有） */
	thoughts: Array<{ blockId: string; text: string }>;
	chapterTitle: string;
	chapterIdx: number;
	createTime: number;
	bookTitle: string;
	author?: string;
}

/** 按章节分组并配对想法，逻辑与渲染层保持一致 */
function buildEntries(payload: BookPayload, stripImages: boolean): Entry[] {
	const chapterByUid = new Map(payload.chapters.map((c) => [c.chapterUid, c]));
	const byRange = new Map<string, Highlight>();
	for (const h of payload.highlights) {
		if (h.range) byRange.set(`${h.chapterUid}:${h.range}`, h);
	}

	const entries: Entry[] = [];
	const groupByBookmark = new Map<string, Entry>();

	for (const h of payload.highlights) {
		const text = cleanMarkText(h.markText, stripImages);
		if (!text) continue;
		const ch = chapterByUid.get(h.chapterUid);
		const entry: Entry = {
			kind: 'highlight',
			blockId: highlightBlockId(h.bookmarkId),
			text,
			thoughts: [],
			chapterTitle: ch?.title ?? '未归类章节',
			chapterIdx: ch?.chapterIdx ?? Number.MAX_SAFE_INTEGER,
			createTime: h.createTime,
			bookTitle: payload.item.title,
			author: payload.item.author,
		};
		entries.push(entry);
		groupByBookmark.set(h.bookmarkId, entry);
	}

	// 配对想法：配不上的作为独立条目
	for (const t of payload.thoughts) {
		const uid = t.chapterUid ?? -1;
		const content = cleanMarkText(t.content, stripImages);
		if (!content) continue;
		const tid = thoughtBlockId(t.reviewId);

		if (t.range) {
			const h = byRange.get(`${uid}:${t.range}`);
			const group = h ? groupByBookmark.get(h.bookmarkId) : undefined;
			if (group) {
				group.thoughts.push({ blockId: tid, text: content });
				continue;
			}
		}

		const ch = chapterByUid.get(uid);
		entries.push({
			kind: 'thought',
			blockId: tid,
			text: content,
			thoughts: [],
			chapterTitle: ch?.title ?? (uid === -1 ? '全书想法' : '未归类章节'),
			chapterIdx: ch?.chapterIdx ?? Number.MAX_SAFE_INTEGER,
			createTime: t.createTime,
			bookTitle: payload.item.title,
			author: payload.item.author,
		});
	}

	entries.sort((a, b) => {
		if (a.chapterIdx !== b.chapterIdx) return a.chapterIdx - b.chapterIdx;
		return a.createTime - b.createTime;
	});
	return entries;
}

export class HighlightPanelView extends ItemView {
	private plugin: ReadTracePlugin;
	private rootEl!: HTMLElement;
	private bookId: string | null = null;
	private query = '';
	private onlyStarred = false;
	/** 当前渲染用的条目，供进度条局部刷新 */
	private entries: Entry[] = [];
	private progressEl: HTMLElement | null = null;

	constructor(leaf: WorkspaceLeaf, plugin: ReadTracePlugin) {
		super(leaf);
		this.plugin = plugin;
	}

	getViewType(): string {
		return VIEW_TYPE_HIGHLIGHT_PANEL;
	}

	getDisplayText(): string {
		return '读痕 · 划线';
	}

	getIcon(): string {
		return 'list';
	}

	async onOpen(): Promise<void> {
		this.contentEl.empty();
		this.contentEl.addClass('rt-panel');
		this.rootEl = this.contentEl.createDiv({ cls: 'rt-root' });

		this.registerEvent(
			this.app.workspace.on('active-leaf-change', () => {
				void this.syncWithActiveFile();
			}),
		);

		await this.syncWithActiveFile();
	}

	async onClose(): Promise<void> {
		this.contentEl.empty();
	}

	/** 显式指定一本书（从书架视图点进来） */
	async setBook(bookId: string): Promise<void> {
		this.bookId = bookId;
		await this.render();
	}

	/** 当前活动文件是生成层笔记时自动跟随 */
	private async syncWithActiveFile(): Promise<void> {
		const id = this.plugin.getActiveBookId();
		if (id && id !== this.bookId) {
			this.bookId = id;
			await this.render();
			return;
		}
		if (!this.bookId) await this.render();
	}

	async refresh(): Promise<void> {
		await this.render();
	}

	private async render(): Promise<void> {
		const el = this.rootEl;
		el.empty();

		if (!this.bookId) {
			this.renderEmpty(el, '打开一本书的笔记，或从书架点「划线」按钮');
			return;
		}

		const payload = await this.plugin.getPayload(this.bookId);
		if (!payload) {
			this.renderEmpty(el, '读不到这本书的数据');
			return;
		}

		const bookId = this.bookId;
		const entries = buildEntries(payload, this.plugin.settings.stripImagePlaceholders);
		this.entries = entries;
		this.renderHeader(el, payload, entries);

		const toolbar = el.createDiv({ cls: 'rt-hl-toolbar' });
		const search = toolbar.createEl('input', {
			type: 'search',
			cls: 'rt-search',
			attr: { placeholder: '搜索划线与想法' },
		});
		search.value = this.query;

		const starFilter = toolbar.createEl('button', {
			cls: `rt-chip${this.onlyStarred ? ' is-on' : ''}`,
			attr: { 'aria-pressed': String(this.onlyStarred), title: '只看收藏' },
		});
		const starIcon = starFilter.createSpan({ cls: 'rt-chip-icon' });
		setIcon(starIcon, 'star');
		starFilter.createSpan({ text: '收藏', cls: 'rt-chip-text' });

		const progressEl = el.createDiv({ cls: 'rt-hl-progress' });
		this.progressEl = progressEl;
		const listEl = el.createDiv({ cls: 'rt-hl-list' });

		const draw = () => {
			listEl.empty();
			const q = this.query.trim().toLowerCase();
			let shown = 0;
			let lastChapter = '';

			for (const e of entries) {
				if (this.onlyStarred && !this.plugin.isStarred(bookId, e.blockId)) continue;

				const thoughtText = e.thoughts.map((t) => t.text).join(' ');
				if (q && !`${e.text} ${thoughtText} ${e.chapterTitle}`.toLowerCase().includes(q)) continue;

				if (e.chapterTitle !== lastChapter) {
					lastChapter = e.chapterTitle;
					listEl.createDiv({ text: e.chapterTitle, cls: 'rt-hl-chapter' });
				}

				this.renderEntry(listEl, e, bookId);
				shown++;
			}

			if (shown === 0) {
				const hint = this.onlyStarred
					? '这本书还没有收藏的划线'
					: q
						? '没有匹配的划线'
						: '这本书还没有划线';
				listEl.createDiv({ text: hint, cls: 'rt-empty' });
			}

			this.renderProgress(progressEl, entries, bookId);
		};

		search.addEventListener('input', () => {
			this.query = search.value;
			draw();
		});
		starFilter.addEventListener('click', () => {
			this.onlyStarred = !this.onlyStarred;
			starFilter.toggleClass('is-on', this.onlyStarred);
			starFilter.setAttribute('aria-pressed', String(this.onlyStarred));
			draw();
		});

		draw();
	}

	private renderHeader(el: HTMLElement, payload: BookPayload, entries: Entry[]): void {
		const header = el.createDiv({ cls: 'rt-panel-header' });
		const titleBox = header.createDiv({ cls: 'rt-panel-titlebox' });
		titleBox.createEl('h3', { text: payload.item.title, cls: 'rt-h3' });

		const sub: string[] = [];
		if (payload.item.author) sub.push(payload.item.author);
		sub.push(`${payload.highlights.length} 条划线`);
		sub.push(`${payload.thoughts.length} 条想法`);
		titleBox.createDiv({ text: sub.join(' · '), cls: 'rt-panel-sub' });

		const actions = header.createDiv({ cls: 'rt-panel-actions' });
		const openBtn = actions.createEl('button', {
			cls: 'rt-icon-btn',
			attr: { 'aria-label': '打开笔记', title: '打开笔记' },
		});
		setIcon(openBtn, 'file-text');
		openBtn.addEventListener('click', async () => {
			const path = `${this.plugin.settings.booksFolder}/${payload.item.title}.md`;
			const file = this.app.vault.getFileByPath(path);
			if (file) await this.app.workspace.getLeaf('tab').openFile(file);
			else new Notice('笔记尚未生成，请先在书架点「生成笔记」');
		});

		void entries;
	}

	/** 底部进度：「已处理 8/12」 */
	private renderProgress(el: HTMLElement, entries: Entry[], bookId: string): void {
		el.empty();
		const total = entries.length;
		if (total === 0) return;

		const handled = entries.filter((e) => this.plugin.getMarks()[bookId]?.[e.blockId]?.handledAt !== undefined)
			.length;
		const starred = entries.filter((e) => this.plugin.isStarred(bookId, e.blockId)).length;

		const parts: string[] = [`已处理 ${handled}/${total}`];
		if (starred > 0) parts.push(`收藏 ${starred}`);

		el.createDiv({ text: parts.join(' · '), cls: 'rt-hl-progress-text' });
		const track = el.createDiv({ cls: 'rt-progress-track' });
		const fill = track.createDiv({ cls: 'rt-progress-fill' });
		fill.style.width = `${Math.round((handled / total) * 100)}%`;
	}

	private renderEntry(parent: HTMLElement, e: Entry, bookId: string): void {
		const starred = this.plugin.isStarred(bookId, e.blockId);
		const handled = this.plugin.getMarks()[bookId]?.[e.blockId]?.handledAt !== undefined;

		const item = parent.createDiv({
			cls: `rt-hl${starred ? ' is-starred' : ''}${handled ? ' is-handled' : ''}`,
		});

		if (e.kind === 'thought') {
			const thoughtEl = item.createDiv({ cls: 'rt-hl-thought is-standalone' });
			thoughtEl.createSpan({ text: '想法', cls: 'rt-hl-thought-label' });
			thoughtEl.createSpan({ text: e.text, cls: 'rt-hl-thought-text' });
		} else {
			item.createDiv({ text: e.text, cls: 'rt-hl-text' });
		}

		for (const t of e.thoughts) {
			const thoughtEl = item.createDiv({ cls: 'rt-hl-thought' });
			thoughtEl.createSpan({ text: '想法', cls: 'rt-hl-thought-label' });
			thoughtEl.createSpan({ text: t.text, cls: 'rt-hl-thought-text' });
		}

		const foot = item.createDiv({ cls: 'rt-hl-foot' });
		if (e.createTime) foot.createSpan({ text: formatDate(e.createTime), cls: 'rt-hl-date' });

		const source: RefSource = {
			text: e.text,
			bookTitle: e.bookTitle,
			author: e.author,
			createTime: e.createTime,
			chapterTitle: e.chapterTitle,
		};
		const target: RefTarget = { note: e.bookTitle, blockId: e.blockId };

		// 复制：给出可安全粘贴的引用（指向 ID，不声明 ID）
		this.actionBtn(foot, 'copy', '复制引用', async () => {
			const link = buildRefLink(target, 'link');
			if (!link) return;
			await this.copyText(link);
			await this.plugin.markHandled(bookId, e.blockId);
			this.renderProgressRefresh(bookId);
		});

		// 插入：只写正文，绝不带 ^id 行
		this.actionBtn(foot, 'arrow-down-to-line', '插入到光标处', async () => {
			const callout = buildCalloutRef(source, target, { showChapter: true, linkBack: true });
			if (!callout) return;
			const ok = await this.insertAtCursor(callout);
			if (ok) {
				await this.plugin.markHandled(bookId, e.blockId);
				this.renderProgressRefresh(bookId);
			}
		});

		// 收藏：本地状态，不写笔记文件
		const starBtn = this.actionBtn(
			foot,
			starred ? 'star' : 'star',
			starred ? '取消收藏' : '收藏',
			async () => {
				const now = await this.plugin.toggleStar(bookId, e.blockId);
				item.toggleClass('is-starred', now);
				starBtn.toggleClass('is-active', now);
				starBtn.setAttribute('aria-label', now ? '取消收藏' : '收藏');
				starBtn.setAttribute('title', now ? '取消收藏' : '收藏');
				this.renderProgressRefresh(bookId);
				// 筛选态下取消收藏，这条就不该再留在列表里 —— 需要整表重绘
				if (this.onlyStarred && !now) void this.render();
			},
		);
		starBtn.toggleClass('is-active', starred);

		// 提升：变成永久笔记
		this.actionBtn(foot, 'file-plus', '提升为永久笔记', async () => {
			await this.promote(bookId, source, target);
		});
	}

	private async promote(
		bookId: string,
		source: RefSource,
		target: RefTarget,
	): Promise<void> {
		const result = await this.plugin.promoteToCard(bookId, source, target);
		if (!result) return;

		const file = this.app.vault.getFileByPath(result.path);
		if (file) await this.app.workspace.getLeaf('tab').openFile(file);

		this.renderProgressRefresh(bookId);
		new Notice(`已创建永久笔记：${result.path}`);
	}

	private renderProgressRefresh(bookId: string): void {
		if (!this.progressEl || this.bookId !== bookId) return;
		this.renderProgress(this.progressEl, this.entries, bookId);
	}

	private actionBtn(
		parent: HTMLElement,
		icon: string,
		label: string,
		handler: () => Promise<void>,
	): HTMLButtonElement {
		const btn = parent.createEl('button', {
			cls: 'rt-icon-btn',
			attr: { 'aria-label': label, title: label },
		});
		setIcon(btn, icon);
		btn.addEventListener('click', () => void handler());
		return btn;
	}

	private async copyText(text: string): Promise<void> {
		try {
			await navigator.clipboard.writeText(text);
			new Notice('已复制引用');
		} catch {
			new Notice('复制失败，请手动选择文本');
		}
	}

	/** 在主编辑页的光标处插入文本，点击侧边栏后仍使用该页保留的编辑位置。 */
	private async insertAtCursor(text: string): Promise<boolean> {
		const workspace = this.app.workspace;
		const activeView = workspace.getActiveViewOfType(MarkdownView);
		// 点击侧边栏按钮会让 activeLeaf 变成划线面板。只回到最近的主页面，
		// 不遍历其他笔记，也不缓存可能已经关闭的 MarkdownView。
		const mainView = workspace.getMostRecentLeaf()?.view;
		const view = activeView ?? (mainView instanceof MarkdownView ? mainView : null);
		if (!view) {
			new Notice('请先打开一个 Markdown 笔记');
			return false;
		}
		if (view.getMode() !== 'source') {
			new Notice('请先将目标 Markdown 笔记切换到编辑模式');
			return false;
		}
		const editor = view.editor;
		const cursor = editor.getCursor();
		const before = editor.getLine(cursor.line).slice(0, cursor.ch);
		const after = editor.getLine(cursor.line).slice(cursor.ch);
		editor.replaceSelection(withBreathingRoom(text, before.slice(-1), after.slice(0, 1)));
		workspace.setActiveLeaf(view.leaf, { focus: true });
		editor.focus();
		new Notice('已插入');
		return true;
	}

	private renderEmpty(el: HTMLElement, hint: string): void {
		const box = el.createDiv({ cls: 'rt-empty-box' });
		const icon = box.createDiv({ cls: 'rt-empty-icon' });
		setIcon(icon, 'list');
		box.createDiv({ text: hint, cls: 'rt-empty-text' });
	}
}

export const VIEW_TYPE_HIGHLIGHT_PANEL = 'weread-traces-highlights';

/** 供测试复用的纯函数导出 */
export { buildEntries, buildPlainQuote };
