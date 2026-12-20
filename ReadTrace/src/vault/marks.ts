/**
 * 本地收藏与处理状态。
 *
 * ── 为什么状态必须存在插件自己的 data.json 里 ──
 *
 * 微信读书接口只读，没有「收藏划线」这种能力。所以收藏是**纯本地**概念。
 *
 * 状态绝不写进生成层 frontmatter：
 * 1. 生成层每次同步整段重写，frontmatter 由渲染层全权产出，写进去下次就被冲掉。
 * 2. 写了就破坏幂等 —— 每次同步都会因为一个本地字段而重写文件，
 *    在双同步引擎环境下等于天天制造冲突。
 * 3. 前端字段会被 Obsidian 的属性面板当成库内数据，误导用户以为它能同步。
 *
 * data.json 不随库同步（Obsidian 默认排除 `.obsidian/`），
 * 所以收藏天然是「本设备的状态」。这符合预期：
 * 收藏是阅读时的临时标记，真正的沉淀发生在「提升为永久笔记」之后 ——
 * 那个文件在库内，跟着库走。
 */

/** 一条本地状态记录 */
export interface LocalMark {
	/** 收藏时间，Unix 毫秒 */
	starredAt?: number;
	/** 处理时间（插入或复制过），Unix 毫秒 */
	handledAt?: number;
}

/** bookId → (blockId → 状态) */
export type MarkStore = Record<string, Record<string, LocalMark>>;

/** 空存储 */
export const EMPTY_STORE: MarkStore = {};

/** 归一化：容忍旧数据、脏数据、手动编辑过的 data.json */
export function normalizeStore(raw: unknown): MarkStore {
	if (!raw || typeof raw !== 'object') return {};
	const out: MarkStore = {};
	for (const [bookId, book] of Object.entries(raw as Record<string, unknown>)) {
		if (!bookId || !book || typeof book !== 'object') continue;
		const inner: Record<string, LocalMark> = {};
		for (const [blockId, mark] of Object.entries(book as Record<string, unknown>)) {
			if (!blockId || !mark || typeof mark !== 'object') continue;
			const m = mark as LocalMark;
			const entry: LocalMark = {};
			if (typeof m.starredAt === 'number' && Number.isFinite(m.starredAt)) {
				entry.starredAt = m.starredAt;
			}
			if (typeof m.handledAt === 'number' && Number.isFinite(m.handledAt)) {
				entry.handledAt = m.handledAt;
			}
			if (entry.starredAt !== undefined || entry.handledAt !== undefined) {
				inner[blockId] = entry;
			}
		}
		if (Object.keys(inner).length > 0) out[bookId] = inner;
	}
	return out;
}

/** 读一条状态 */
export function getMark(store: MarkStore, bookId: string, blockId: string): LocalMark | undefined {
	return store[bookId]?.[blockId];
}

/** 是否已收藏 */
export function isStarred(store: MarkStore, bookId: string, blockId: string): boolean {
	return store[bookId]?.[blockId]?.starredAt !== undefined;
}

/** 是否已处理 */
export function isHandled(store: MarkStore, bookId: string, blockId: string): boolean {
	return store[bookId]?.[blockId]?.handledAt !== undefined;
}

/**
 * 切换收藏，返回新存储。
 *
 * 纯函数，不改入参 —— 调用方负责替换并落盘。
 */
export function toggleStar(store: MarkStore, bookId: string, blockId: string, now: number): MarkStore {
	const book = store[bookId] ?? {};
	const mark = book[blockId] ?? {};
	const next: LocalMark = { ...mark };
	if (next.starredAt === undefined) next.starredAt = now;
	else delete next.starredAt;
	return withMark(store, bookId, blockId, next);
}

/** 标记为已处理，返回新存储 */
export function markHandled(store: MarkStore, bookId: string, blockId: string, now: number): MarkStore {
	const book = store[bookId] ?? {};
	const mark = book[blockId] ?? {};
	if (mark.handledAt !== undefined) return store; // 已是处理过，不重复改写
	return withMark(store, bookId, blockId, { ...mark, handledAt: now });
}

/** 写入一条状态，清理掉空记录与空分组 */
function withMark(store: MarkStore, bookId: string, blockId: string, mark: LocalMark): MarkStore {
	const out: MarkStore = { ...store };
	const book = { ...(out[bookId] ?? {}) };

	if (mark.starredAt === undefined && mark.handledAt === undefined) {
		delete book[blockId];
	} else {
		book[blockId] = mark;
	}

	if (Object.keys(book).length === 0) delete out[bookId];
	else out[bookId] = book;

	return out;
}

/** 一本书里已收藏的 block ID 集合 */
export function starredIds(store: MarkStore, bookId: string): string[] {
	const book = store[bookId];
	if (!book) return [];
	return Object.entries(book)
		.filter(([, m]) => m.starredAt !== undefined)
		.sort((a, b) => (b[1].starredAt ?? 0) - (a[1].starredAt ?? 0))
		.map(([id]) => id);
}

/** 一本书里已处理的 block ID 数量 */
export function handledCount(store: MarkStore, bookId: string): number {
	const book = store[bookId];
	if (!book) return 0;
	return Object.values(book).filter((m) => m.handledAt !== undefined).length;
}

/** 收藏总数（跨书） */
export function starredCount(store: MarkStore): number {
	let n = 0;
	for (const book of Object.values(store)) {
		for (const m of Object.values(book)) if (m.starredAt !== undefined) n++;
	}
	return n;
}
