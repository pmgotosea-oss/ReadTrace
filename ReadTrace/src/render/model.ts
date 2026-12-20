/**
 * 视图模型：把领域数据整理成 UI 直接可用的形状。
 *
 * 纯函数，不依赖 Obsidian，因此可在 Node 里测试。
 * 视图层只读本模块的输出，不直接接触 BookPayload。
 */

import type { BookPayload, BookProgress, ReadStatus, ShelfItem } from '../types';
import { primaryCategory } from '../util/category';

/** 书架中单本书的展示模型 */
export interface BookCard {
	item: ShelfItem;
	status: ReadStatus;
	progress?: number;
	readTime?: number;
	noteCount: number;
	thoughtCount: number;
	bookmarkCount: number;
	/** 是否已同步到本地（有生成层文件） */
	synced: boolean;
}

/** 书架筛选条件 */
export interface ShelfFilter {
	/** 关键词，匹配书名与作者 */
	query?: string;
	/** 一级分类，如「文学」。空表示全部分类 */
	category?: string;
	/** 阅读状态 */
	status?: ReadStatus | 'all';
	/** 同步状态 */
	sync?: 'all' | 'synced' | 'remote-only' | 'local-only';
	/** 书单名称 */
	shelf?: string;
	/** 条目类型 */
	kind?: ShelfItem['kind'] | 'all';
}

/** 书架排序方式 */
export type ShelfSort = 'recent' | 'title' | 'progress' | 'notes';

/** 书架统计 */
export interface ShelfStats {
	totalBooks: number;
	ebooks: number;
	albums: number;
	articleCollections: number;
	reading: number;
	finished: number;
	unread: number;
	totalHighlights: number;
	totalThoughts: number;
	syncedCount: number;
}

/** 视图模型 */
export interface ViewModel {
	books: BookCard[];
	progressByBookId: Record<string, BookProgress>;
	/** 可用于筛选的一级分类列表，按数量降序 */
	categories: string[];
	/** 书单列表 */
	shelves: string[];
	stats: ShelfStats;
}

/** 判定阅读状态 */
export function statusOf(item: ShelfItem, progress?: BookProgress): ReadStatus {
	if (item.finished) return 'finished';
	if (progress && progress.progress > 0) return 'reading';
	// 没有进度数据时，用最近阅读时间兜底：有阅读时间即视为在读
	if (item.readUpdateTime && item.readUpdateTime > 0) return 'reading';
	return 'unread';
}

/**
 * 取一级分类。「文学/科幻」「经济理财-商业」→「文学」「经济理财」。
 *
 * 实现见 util/category —— 书脊配色也要用同一套切分规则，所以单独成模块。
 * 这里再导出一次，是为了不改动已有的 `from '../render/model'` 引用点。
 */
export { primaryCategory };

/** 构建视图模型 */
export function buildViewModel(
	payloads: BookPayload[],
	syncedIds?: Set<string>,
): ViewModel {
	const books: BookCard[] = [];
	const progressByBookId: Record<string, BookProgress> = {};
	const categoryCount = new Map<string, number>();
	const shelfSet = new Set<string>();

	const stats: ShelfStats = {
		totalBooks: 0,
		ebooks: 0,
		albums: 0,
		articleCollections: 0,
		reading: 0,
		finished: 0,
		unread: 0,
		totalHighlights: 0,
		totalThoughts: 0,
		syncedCount: 0,
	};

	for (const p of payloads) {
		const { item, progress, notebook } = p;
		const status = statusOf(item, progress);

		if (progress) progressByBookId[item.bookId] = progress;

		const card: BookCard = {
			item,
			status,
			progress: progress?.progress,
			readTime: progress?.readTime,
			noteCount: notebook?.noteCount ?? p.highlights.length,
			thoughtCount: notebook?.reviewCount ?? p.thoughts.length,
			bookmarkCount: notebook?.bookmarkCount ?? 0,
			synced: syncedIds ? syncedIds.has(item.bookId) : false,
		};
		books.push(card);

		stats.totalBooks++;
		if (item.kind === 'ebook') stats.ebooks++;
		else if (item.kind === 'album') stats.albums++;
		else stats.articleCollections++;

		if (status === 'reading') stats.reading++;
		else if (status === 'finished') stats.finished++;
		else stats.unread++;

		stats.totalHighlights += card.noteCount;
		stats.totalThoughts += card.thoughtCount;
		if (card.synced) stats.syncedCount++;

		const cat = primaryCategory(item.category);
		if (cat) categoryCount.set(cat, (categoryCount.get(cat) ?? 0) + 1);

		for (const s of item.shelves ?? []) {
			if (s && s.trim()) shelfSet.add(s.trim());
		}
	}

	const categories = Array.from(categoryCount.entries())
		.sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh-CN'))
		.map(([name]) => name);

	return {
		books,
		progressByBookId,
		categories,
		shelves: Array.from(shelfSet).sort((a, b) => a.localeCompare(b, 'zh-CN')),
		stats,
	};
}

/**
 * 书架排序。
 *
 * 置顶项始终优先。相同排序键时按 bookId 稳定排序，避免视图抖动。
 */
export function sortBookshelf(
	items: ShelfItem[],
	sort: ShelfSort,
	progressByBookId?: Record<string, BookProgress>,
): ShelfItem[] {
	const out = [...items];

	const byId = (a: ShelfItem, b: ShelfItem) => a.bookId.localeCompare(b.bookId);

	out.sort((a, b) => {
		// 置顶优先
		if (a.top !== b.top) return a.top ? -1 : 1;

		switch (sort) {
			case 'title': {
				const c = a.title.localeCompare(b.title, 'zh-CN');
				return c !== 0 ? c : byId(a, b);
			}
			case 'progress': {
				const pa = progressByBookId?.[a.bookId]?.progress ?? (a.finished ? 100 : 0);
				const pb = progressByBookId?.[b.bookId]?.progress ?? (b.finished ? 100 : 0);
				if (pb !== pa) return pb - pa;
				return byId(a, b);
			}
			case 'notes':
			case 'recent':
			default: {
				const ta = a.readUpdateTime ?? 0;
				const tb = b.readUpdateTime ?? 0;
				if (tb !== ta) return tb - ta;
				return byId(a, b);
			}
		}
	});

	return out;
}

/**
 * 书架筛选。
 *
 * 多个条件是「与」关系。空条件视为不限制。
 */
export function filterBookshelf(cards: BookCard[], f: ShelfFilter): BookCard[] {
	const q = f.query?.trim().toLowerCase() ?? '';

	return cards.filter((c) => {
		if (q) {
			const hay = `${c.item.title} ${c.item.author}`.toLowerCase();
			if (!hay.includes(q)) return false;
		}

		if (f.category) {
			if (primaryCategory(c.item.category) !== f.category) return false;
		}

		if (f.status && f.status !== 'all') {
			if (c.status !== f.status) return false;
		}

		if (f.sync && f.sync !== 'all') {
			if (f.sync === 'synced' && !c.synced) return false;
			if (f.sync === 'remote-only' && c.synced) return false;
			if (f.sync === 'local-only' && !c.synced) return false;
		}

		if (f.shelf) {
			if (!(c.item.shelves ?? []).includes(f.shelf)) return false;
		}

		if (f.kind && f.kind !== 'all') {
			if (c.item.kind !== f.kind) return false;
		}

		return true;
	});
}

/** 应用筛选与排序，返回最终展示列表 */
export function queryBookshelf(
	cards: BookCard[],
	filter: ShelfFilter,
	sort: ShelfSort,
	progressByBookId?: Record<string, BookProgress>,
): BookCard[] {
	const filtered = filterBookshelf(cards, filter);
	const order = sortBookshelf(
		filtered.map((c) => c.item),
		sort,
		progressByBookId,
	);
	const byId = new Map(filtered.map((c) => [c.item.bookId, c]));
	return order.map((i) => byId.get(i.bookId)).filter((c): c is BookCard => !!c);
}
