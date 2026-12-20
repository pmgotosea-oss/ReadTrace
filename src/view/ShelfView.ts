/**
 * 书架视图。
 *
 * 三种视图模式：
 *   封面墙（wall）  —— 靠视觉记忆挑书（"那本蓝封面的"），适合 20–50 本
 *   书脊墙（spine） —— 靠书名扫读定位（"《万历十五年》在哪"），100+ 本一屏可见
 *   列表（list）    —— 查数据用
 *
 * 三者共用同一套筛选与排序状态。切视图不丢筛选 —— 否则用户会在每个视图里
 * 各配一遍，等于把筛选功能废掉。
 *
 * 视图模式与两套密度档位持久化在插件设置里（不随库同步，是本设备偏好）。
 */

import { ItemView, WorkspaceLeaf, setIcon } from 'obsidian';
import type ReadTracePlugin from '../main';
import type { BookCard, ShelfSort, ViewModel } from '../render/model';
import { primaryCategory } from '../render/model';
import { formatDuration } from '../render/escape';
import { VIEW_TYPE_HIGHLIGHT_PANEL } from './HighlightPanelView';
import {
	SPINE_WIDTH,
	VIEW_MODE_LABEL,
	WALL_WIDTH,
	groupByStatus,
	spineHeight,
	spineTitleClass,
	spineTone,
	upgradeCoverSpec,
	type ShelfViewMode,
	type SpineWidth,
	type WallDensity,
} from './shelfLayout';

export const VIEW_TYPE_SHELF = 'weread-traces-shelf';

/** 类型筛选档位 */
type ShelfKindFilter = 'all' | 'ebook' | 'album' | 'article-collection';

const SORTS: Array<{ id: ShelfSort; label: string }> = [
	{ id: 'recent', label: '最近阅读' },
	{ id: 'title', label: '书名' },
	{ id: 'progress', label: '进度' },
	{ id: 'notes', label: '笔记数' },
];

const KINDS: Array<{ id: ShelfKindFilter; label: string }> = [
	{ id: 'all', label: '全部类型' },
	{ id: 'ebook', label: '电子书' },
	{ id: 'album', label: '有声书' },
	{ id: 'article-collection', label: '文章收藏' },
];

const VIEW_MODES: Array<{ id: ShelfViewMode; icon: string }> = [
	{ id: 'wall', icon: 'layout-grid' },
	{ id: 'spine', icon: 'library' },
	{ id: 'list', icon: 'list' },
];

const WALL_DENSITIES: Array<{ id: WallDensity; label: string }> = [
	{ id: 'large', label: '大' },
	{ id: 'medium', label: '中' },
	{ id: 'small', label: '小' },
];

const SPINE_WIDTHS: Array<{ id: SpineWidth; label: string }> = [
	{ id: 'narrow', label: '窄' },
	{ id: 'standard', label: '标准' },
	{ id: 'wide', label: '宽' },
];

const STATUS_LABEL: Record<BookCard['status'], string> = {
	reading: '在读',
	finished: '读完',
	unread: '未读',
};

export class ShelfView extends ItemView {
	private plugin: ReadTracePlugin;
	private rootEl!: HTMLElement;
	private bodyEl!: HTMLElement;
	private toolbarEl!: HTMLElement;

	/** 筛选与排序 —— 三种视图共用，切视图不重置 */
	private state: { query: string; category: string; sort: ShelfSort; kind: ShelfKindFilter } = {
		query: '',
		category: '',
		sort: 'recent',
		kind: 'all',
	};

	/** 当前查询结果，切换视图模式时直接重绘，不必重跑筛选 */
	private cards: BookCard[] = [];

	/** 分类列表，工具栏下拉用。render 时从 model 取，避免每次重建工具栏都重拉数据 */
	private categories: string[] = [];

	constructor(leaf: WorkspaceLeaf, plugin: ReadTracePlugin) {
		super(leaf);
		this.plugin = plugin;
	}

	getViewType(): string {
		return VIEW_TYPE_SHELF;
	}

	getDisplayText(): string {
		return '读痕 · 书架';
	}

	getIcon(): string {
		return 'book-open';
	}

	async onOpen(): Promise<void> {
		this.contentEl.empty();
		this.contentEl.addClass('rt-shelf');
		this.rootEl = this.contentEl.createDiv({ cls: 'rt-root' });
		await this.render();
	}

	async onClose(): Promise<void> {
		this.contentEl.empty();
	}

	/** 外部数据变化后调用，刷新整个视图 */
	async refresh(): Promise<void> {
		await this.render();
	}

	private async render(): Promise<void> {
		const el = this.rootEl;
		el.empty();

		let model: ViewModel;
		try {
			model = await this.plugin.getViewModel();
		} catch (e) {
			this.renderEmpty(el, e instanceof Error ? e.message : String(e));
			return;
		}

		const { cards } = await this.plugin.queryBooks(
			{ query: this.state.query, category: this.state.category, kind: this.state.kind },
			this.state.sort,
		);
		this.cards = cards;
		this.categories = model.categories;

		this.renderHeader(el);
		this.renderStats(el, model);
		this.toolbarEl = el.createDiv({ cls: 'rt-toolbar' });
		this.renderToolbar();
		this.bodyEl = el.createDiv({ cls: 'rt-shelf-body' });
		this.renderBody();
	}

	/* ───────────── 头部 ───────────── */

	private renderHeader(el: HTMLElement): void {
		const header = el.createDiv({ cls: 'rt-header' });

		const titleWrap = header.createDiv({ cls: 'rt-header-title' });
		titleWrap.createEl('h2', { text: '书架', cls: 'rt-h2' });
		// 直接用数据源的 displayName，不再自己拼 —— 三种来源各有一个名字，
		// 硬编码「演示数据 / 微信读书」在新增来源时会漏。
		titleWrap.createEl('span', { text: this.plugin.dataSourceName, cls: 'rt-badge' });

		const actions = header.createDiv({ cls: 'rt-header-actions' });

		const genBtn = actions.createEl('button', { cls: 'rt-btn rt-btn-primary' });
		setIcon(genBtn, 'download');
		genBtn.createSpan({ text: '生成笔记' });
		genBtn.addEventListener('click', async () => {
			genBtn.disabled = true;
			await this.plugin.generateAll(false);
			genBtn.disabled = false;
			await this.refresh();
		});

		const previewBtn = actions.createEl('button', { cls: 'rt-btn' });
		setIcon(previewBtn, 'eye');
		previewBtn.createSpan({ text: '预览变更' });
		previewBtn.addEventListener('click', async () => {
			await this.plugin.generateAll(true);
		});
	}

	/* ───────────── 统计 ───────────── */

	private renderStats(el: HTMLElement, model: ViewModel): void {
		const s = model.stats;
		const grid = el.createDiv({ cls: 'rt-stats' });

		const items: Array<{ label: string; value: string | number; hint?: string }> = [
			{
				label: '总藏书',
				value: s.totalBooks,
				hint:
					s.articleCollections > 0
						? `电子书 ${s.ebooks} · 文章 ${s.articleCollections}`
						: `电子书 ${s.ebooks}`,
			},
			{ label: '在读', value: s.reading },
			{ label: '读完', value: s.finished },
			{
				label: '划线',
				value: s.totalHighlights,
				hint: `想法 ${s.totalThoughts}`,
			},
			{
				label: '已落地',
				value: `${s.syncedCount}/${s.totalBooks}`,
				hint: '已生成笔记',
			},
		];

		for (const item of items) {
			const cell = grid.createDiv({ cls: 'rt-stat' });
			cell.createDiv({ text: item.label, cls: 'rt-stat-label' });
			cell.createDiv({ text: String(item.value), cls: 'rt-stat-value' });
			if (item.hint) cell.createDiv({ text: item.hint, cls: 'rt-stat-hint' });
		}
	}

	/* ───────────── 工具栏 ───────────── */

	/**
	 * 工具栏整体重建。
	 *
	 * 搜索框在 input 事件里只重绘 body，不重建工具栏 —— 否则会丢输入焦点。
	 * 只有视图模式/密度切换才走这里。
	 */
	private renderToolbar(): void {
		const bar = this.toolbarEl;
		bar.empty();

		const search = bar.createEl('input', {
			type: 'search',
			cls: 'rt-search',
			attr: { placeholder: '搜索书名或作者' },
		});
		search.value = this.state.query;
		search.addEventListener('input', () => {
			this.state.query = search.value;
			void this.reloadBody();
		});

		const catSelect = bar.createEl('select', { cls: 'rt-select' });
		catSelect.createEl('option', { value: '', text: '全部分类' });
		for (const cat of this.categories) {
			catSelect.createEl('option', { value: cat, text: cat });
		}
		catSelect.value = this.state.category;
		catSelect.addEventListener('change', () => {
			this.state.category = catSelect.value;
			void this.reloadBody();
		});

		const kindSelect = bar.createEl('select', { cls: 'rt-select' });
		for (const k of KINDS) {
			kindSelect.createEl('option', { value: k.id, text: k.label });
		}
		kindSelect.value = this.state.kind;
		kindSelect.addEventListener('change', () => {
			this.state.kind = kindSelect.value as ShelfKindFilter;
			void this.reloadBody();
		});

		const sortSelect = bar.createEl('select', { cls: 'rt-select' });
		for (const s of SORTS) {
			sortSelect.createEl('option', { value: s.id, text: s.label });
		}
		sortSelect.value = this.state.sort;
		sortSelect.addEventListener('change', () => {
			this.state.sort = sortSelect.value as ShelfSort;
			void this.reloadBody();
		});

		bar.createDiv({ cls: 'rt-toolbar-spacer' });

		this.renderModeSwitch(bar);
		this.renderDensitySwitch(bar);
	}

	/** 视图模式切换 */
	private renderModeSwitch(bar: HTMLElement): void {
		const seg = bar.createDiv({ cls: 'rt-seg', attr: { role: 'group', 'aria-label': '视图模式' } });
		for (const m of VIEW_MODES) {
			const btn = seg.createEl('button', {
				cls: `rt-seg-btn${this.plugin.settings.shelfView === m.id ? ' is-on' : ''}`,
				attr: { 'aria-label': VIEW_MODE_LABEL[m.id], title: VIEW_MODE_LABEL[m.id] },
			});
			setIcon(btn, m.icon);
			btn.addEventListener('click', async () => {
				if (this.plugin.settings.shelfView === m.id) return;
				this.plugin.settings.shelfView = m.id;
				await this.plugin.saveSettings();
				// 模式切换要重建工具栏（密度档位随模式变化），但筛选状态不变
				this.renderToolbar();
				this.renderBody();
			});
		}
	}

	/** 密度档位切换。封面墙与书脊墙各有一套，互不共用 */
	private renderDensitySwitch(bar: HTMLElement): void {
		const mode = this.plugin.settings.shelfView;
		if (mode === 'list') return;

		const isWall = mode === 'wall';
		const options = isWall ? WALL_DENSITIES : SPINE_WIDTHS;
		const current = isWall ? this.plugin.settings.wallDensity : this.plugin.settings.spineWidth;

		const wrap = bar.createDiv({ cls: 'rt-density' });
		wrap.createSpan({ text: isWall ? '封面' : '书脊', cls: 'rt-density-label' });
		const seg = wrap.createDiv({ cls: 'rt-seg rt-seg-sm' });
		for (const o of options) {
			const btn = seg.createEl('button', {
				cls: `rt-seg-btn${current === o.id ? ' is-on' : ''}`,
				text: o.label,
			});
			btn.addEventListener('click', async () => {
				if (isWall) {
					if (this.plugin.settings.wallDensity === o.id) return;
					this.plugin.settings.wallDensity = o.id as WallDensity;
				} else {
					if (this.plugin.settings.spineWidth === o.id) return;
					this.plugin.settings.spineWidth = o.id as SpineWidth;
				}
				await this.plugin.saveSettings();
				this.applyDensityVars();
				this.renderToolbar();
			});
		}
	}

	/** 把密度档位写成 CSS 变量，样式表按变量取值 */
	private applyDensityVars(): void {
		const s = this.plugin.settings;
		this.bodyEl.style.setProperty('--rt-wall-w', `${WALL_WIDTH[s.wallDensity]}px`);
		this.bodyEl.style.setProperty('--rt-spine-w', `${SPINE_WIDTH[s.spineWidth]}px`);
	}

	/* ───────────── body ───────────── */

	/** 筛选条件变了：重跑查询再重绘 body（工具栏不动，保住输入焦点） */
	private async reloadBody(): Promise<void> {
		const { cards } = await this.plugin.queryBooks(
			{ query: this.state.query, category: this.state.category, kind: this.state.kind },
			this.state.sort,
		);
		this.cards = cards;
		this.renderBody();
	}

	/** 只重绘 body（视图模式切换、筛选变化都走这里） */
	private renderBody(): void {
		const el = this.bodyEl;
		el.empty();
		this.applyDensityVars();

		if (this.cards.length === 0) {
			el.createDiv({ text: '没有匹配的书', cls: 'rt-empty' });
			return;
		}

		switch (this.plugin.settings.shelfView) {
			case 'spine':
				this.renderSpineWall(el);
				break;
			case 'list':
				this.renderList(el);
				break;
			case 'wall':
			default:
				this.renderWall(el);
				break;
		}
	}

	/* ───────────── 封面墙 ───────────── */

	private renderWall(el: HTMLElement): void {
		const wall = el.createDiv({ cls: 'rt-wall' });
		for (const card of this.cards) {
			wall.appendChild(this.buildCoverTile(card));
		}
	}

	private buildCoverTile(card: BookCard): HTMLElement {
		const tile = createDiv({ cls: 'rt-book' });
		if (card.item.top) tile.addClass('is-top');
		tile.addEventListener('click', () => void this.openPanel(card));

		const cover = tile.createDiv({ cls: 'rt-book-cover' });
		this.fillCover(cover, card);

		if (card.item.top) {
			const pin = cover.createSpan({ cls: 'rt-book-pin', attr: { 'aria-label': '置顶' } });
			setIcon(pin, 'pin');
		}
		if (card.status === 'finished') {
			cover.createSpan({ text: '读完', cls: 'rt-book-badge' });
		}
		if (card.progress !== undefined && card.progress < 100) {
			const bar = cover.createDiv({ cls: 'rt-book-progress' });
			bar.createEl('i', { cls: 'rt-book-progress-fill' }).style.width =
				`${Math.max(0, Math.min(100, card.progress))}%`;
		}

		const info = tile.createDiv({ cls: 'rt-book-info' });
		info.createDiv({ text: card.item.title, cls: 'rt-book-title' });
		info.createDiv({ text: card.item.author || '佚名', cls: 'rt-book-author' });
		info.createDiv({
			text: `${card.noteCount} 划线 · ${card.thoughtCount} 想法`,
			cls: 'rt-book-nums',
		});

		return tile;
	}

	/* ───────────── 书脊墙 ───────────── */

	private renderSpineWall(el: HTMLElement): void {
		const rows = el.createDiv({ cls: 'rt-spine-rows' });

		for (const group of groupByStatus(this.cards)) {
			const row = rows.createDiv({ cls: 'rt-spine-row' });

			const label = row.createDiv({ cls: 'rt-spine-row-label' });
			label.createEl('b', { text: group.label });
			label.createSpan({ text: `${group.cards.length} 本` });

			const shelf = row.createDiv({ cls: 'rt-spine-shelf' });
			for (const card of group.cards) {
				shelf.appendChild(this.buildSpine(card));
			}

			row.createDiv({ cls: 'rt-spine-board' });
		}

		el.createDiv({
			text: '横向可滚动 · 悬停书脊展开封面',
			cls: 'rt-spine-hint',
		});
	}

	private buildSpine(card: BookCard): HTMLElement {
		const tone = spineTone(card.item.category, card.item.bookId);
		const spine = createDiv({
			cls: 'rt-spine',
			attr: { title: `${card.item.title}\n${card.item.author || '佚名'}` },
		});
		spine.style.setProperty('--rt-spine-hue', String(tone.hue));
		spine.style.setProperty('--rt-spine-s', `${tone.saturation}%`);
		spine.style.setProperty('--rt-spine-h', `${spineHeight(card.item.bookId)}px`);
		spine.addEventListener('click', () => void this.openPanel(card));

		// 书脊面：纯色底 + 竖排书名。刻意不渲染封面图 ——
		// 真实书架上你看到的是书脊；封面图压在 34px 上文字读不出来。
		const face = spine.createDiv({ cls: 'rt-spine-face' });
		face.createDiv({ text: card.item.title, cls: `rt-spine-text ${spineTitleClass(card.item.title)}` });

		// 封面层：只有悬停展开才淡入
		const cover = spine.createDiv({ cls: 'rt-spine-cover' });
		this.fillCover(cover, card);

		const meta = cover.createDiv({ cls: 'rt-spine-cover-meta' });
		meta.createDiv({ text: card.item.title, cls: 'rt-spine-cover-title' });
		const parts = [card.item.author || '佚名', `${card.noteCount} 划线`];
		if (card.thoughtCount) parts.push(`${card.thoughtCount} 想法`);
		meta.createDiv({ text: parts.join(' · '), cls: 'rt-spine-cover-nums' });

		return spine;
	}

	/* ───────────── 列表 ───────────── */

	private renderList(el: HTMLElement): void {
		const list = el.createDiv({ cls: 'rt-list' });
		for (const card of this.cards) {
			list.appendChild(this.buildRow(card));
		}
	}

	private buildRow(card: BookCard): HTMLElement {
		const row = createDiv({ cls: 'rt-card' });
		if (card.item.top) row.addClass('is-top');
		row.addEventListener('click', () => void this.openPanel(card));

		const coverWrap = row.createDiv({ cls: 'rt-cover' });
		this.fillCover(coverWrap, card);

		const body = row.createDiv({ cls: 'rt-card-body' });

		const titleLine = body.createDiv({ cls: 'rt-card-title-line' });
		titleLine.createDiv({ text: card.item.title, cls: 'rt-card-title' });
		if (card.item.top) {
			const pin = titleLine.createSpan({ cls: 'rt-tag rt-tag-top' });
			setIcon(pin, 'pin');
		}
		if (card.item.secret) {
			const lock = titleLine.createSpan({ cls: 'rt-tag' });
			setIcon(lock, 'lock');
		}
		if (card.item.kind === 'album') {
			titleLine.createSpan({ text: '有声书', cls: 'rt-tag' });
		} else if (card.item.kind === 'article-collection') {
			titleLine.createSpan({ text: '文章', cls: 'rt-tag' });
		}

		const meta: string[] = [];
		if (card.item.author) meta.push(card.item.author);
		const cat = primaryCategory(card.item.category);
		if (cat) meta.push(cat);
		body.createDiv({ text: meta.join(' · '), cls: 'rt-card-meta' });

		if (card.progress !== undefined) {
			const bar = body.createDiv({ cls: 'rt-progress' });
			const track = bar.createDiv({ cls: 'rt-progress-track' });
			track.createDiv({ cls: 'rt-progress-fill' }).style.width =
				`${Math.max(0, Math.min(100, card.progress))}%`;
			bar.createSpan({ text: `${card.progress}%`, cls: 'rt-progress-text' });
		}

		const nums = body.createDiv({ cls: 'rt-nums' });
		this.numCell(nums, '划线', card.noteCount);
		this.numCell(nums, '想法', card.thoughtCount);
		if (card.readTime) this.numCell(nums, '时长', formatDuration(card.readTime));

		const actions = row.createDiv({ cls: 'rt-card-actions' });
		const statusBadge = actions.createSpan({ cls: `rt-status rt-status-${card.status}` });
		statusBadge.setText(STATUS_LABEL[card.status]);
		if (card.synced) {
			const ok = actions.createSpan({ cls: 'rt-synced', attr: { 'aria-label': '已生成笔记' } });
			setIcon(ok, 'check');
		}

		return row;
	}

	private numCell(parent: HTMLElement, label: string, value: number | string): void {
		const cell = parent.createDiv({ cls: 'rt-num' });
		cell.createSpan({ text: String(value), cls: 'rt-num-value' });
		cell.createSpan({ text: label, cls: 'rt-num-label' });
	}

	/* ───────────── 公共 ───────────── */

	/**
	 * 填充封面容器。
	 *
	 * 封面 URL 一律走 upgradeCoverSpec：把 s_（70×101，很糊）换成 t6_（250×361）。
	 * prefix 原样保留 —— 它不可猜测，自行拼接必 404。
	 * 加载失败降级为书名首字占位，不留破图。
	 */
	private fillCover(wrap: HTMLElement, card: BookCard): void {
		const url = card.item.cover ? upgradeCoverSpec(card.item.cover) : '';
		if (!url) {
			wrap.addClass('is-fallback');
			wrap.createDiv({ text: card.item.title.slice(0, 1), cls: 'rt-cover-fallback' });
			return;
		}
		const img = wrap.createEl('img', { cls: 'rt-cover-img' });
		img.src = url;
		img.alt = card.item.title;
		img.loading = 'lazy';
		img.addEventListener('error', () => {
			img.remove();
			wrap.addClass('is-fallback');
			wrap.createDiv({ text: card.item.title.slice(0, 1), cls: 'rt-cover-fallback' });
		});
	}

	/** 打开该书的划线面板 */
	private async openPanel(card: BookCard): Promise<void> {
		await this.plugin.activateView(VIEW_TYPE_HIGHLIGHT_PANEL);
		const leaves = this.app.workspace.getLeavesOfType(VIEW_TYPE_HIGHLIGHT_PANEL);
		const view = leaves[0]?.view as { setBook?: (id: string) => void } | undefined;
		view?.setBook?.(card.item.bookId);
	}

	/* ───────────── 空态 ───────────── */

	private renderEmpty(el: HTMLElement, reason: string): void {
		const box = el.createDiv({ cls: 'rt-empty-box' });
		const icon = box.createDiv({ cls: 'rt-empty-icon' });
		setIcon(icon, 'book-dashed');
		box.createEl('h3', { text: '还没有书架数据', cls: 'rt-h3' });
		box.createDiv({ text: reason, cls: 'rt-empty-text' });
		const btn = box.createEl('button', { cls: 'rt-btn rt-btn-primary' });
		btn.setText('打开设置');
		btn.addEventListener('click', () => {
			const setting = (this.app as unknown as { setting?: { open(): void; openTabById(id: string): void } })
				.setting;
			setting?.open();
			setting?.openTabById('weread-traces');
		});
	}
}
