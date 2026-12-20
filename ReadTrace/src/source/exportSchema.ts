/**
 * 数据文件的格式契约。
 *
 * 插件只读一个库内 JSON 文件，不发任何网络请求、不持有任何凭据。
 * 文件由外部写入 —— 谁写的、用什么写的，插件不关心也判断不了。
 * 因此本文件既是插件的读取依据，也是写入方唯一需要读的东西。
 *
 * ── 为什么字段名必须是这份契约里的名字 ──
 * 插件不做任何接口字段名映射。让插件去适配 `recordReadingTime` 这类字段名，
 * 等于把上游接口的不稳定传染进核心：上游改一次字段名，所有用户的插件都要发版，
 * 而插件发版要等 Obsidian 审核。写入方按本契约写，插件就永远不用动。
 *
 * ── 硬承诺 ──
 * `bookmarkId` 与 `reviewId` **必须是数据源的原始值**，不得加工。
 * block ID 由 `shortHash(bookmarkId)` 算出，是对用户的跨版本承诺：
 * `[[三体#^wr-h-3f8a2c1d]]` 必须在任何一次同步后仍指向同一条划线。
 * 一旦改写（截断、转数字、重新编号），已有引用会**静默失效** ——
 * 不报错、不提示，笔记里的链接只是不再渲染。
 *
 * ── 为什么 shelf 与 books 分开 ──
 * 实测 25 本有笔记的书里有 6 本**不在书架上**（书被移出书架但笔记还在）。
 * 只从书架建 payload 会静默丢掉这 6 本书的全部笔记。
 * 因此：shelf 是「书架上有什么」，books 是「每本书的笔记详情」，两段独立。
 */

import type {
	BookMeta,
	BookProgress,
	Chapter,
	Highlight,
	NotebookEntry,
	ShelfItem,
	Thought,
	ThoughtKind,
} from '../types';

/** 格式版本。破坏性变更时递增。 */
export const EXPORT_SCHEMA_VERSION = 1;

/** 数据文件顶层结构 */
export interface ExportFile {
	/** 格式版本。缺失或高于本插件支持的版本 → 拒绝读取 */
	schemaVersion: number;
	/** 文件生成时间，ISO 8601。仅用于展示与排错，不参与渲染（渲染层不得含时间） */
	exportedAt?: string;
	/** 写入方标识，仅用于排错。可以是任何字符串 */
	generator?: string;
	/** 书架快照：书架上有哪些条目 */
	shelf: ExportShelf;
	/** 有笔记的书：每本书的完整数据包 */
	books: ExportBook[];
	/**
	 * 写入方自己记的问题清单。
	 *
	 * 插件只展示不处理 —— 例如「某本书划线没拉全」。
	 * 这是唯一能让写入方主动告诉用户「这里数据不全」的地方，
	 * 插件自己看不出来（它只能看到文件里有什么）。
	 */
	warnings?: string[];
}

/** 书架快照 */
export interface ExportShelf {
	/** 电子书 / 导入书 / 公众号类书籍 */
	books: ShelfItem[];
	/** 专辑（有声书）。与 books 完全独立 */
	albums: ShelfItem[];
	/**
	 * 文章收藏入口。
	 *
	 * 上游回包里这是一个 `mp` 对象，`bookId` 字面量是 `"mpbook"`。
	 * 写入方必须合成一个 ShelfItem（kind = 'article-collection'）放进来，
	 * 插件不认 `mp` 这个结构。
	 */
	articleCollection?: ShelfItem | null;
}

/** 单本书的笔记详情 */
export interface ExportBook {
	bookId: string;
	/**
	 * 该书的书架条目。
	 *
	 * 书不在书架上时，写入方需要自己合成一个（title / author / cover 都要有）。
	 * 插件不自己编造标题 —— 编出来的书名会写进用户的笔记文件。
	 */
	item: ShelfItem;
	/** 笔记概览条目。用于增量判定与计数展示 */
	notebook?: NotebookEntry;
	progress?: BookProgress;
	/** 扩展元数据。仅 includeExtendedMeta 开启时才需要 */
	meta?: BookMeta;
	chapters: Chapter[];
	highlights: Highlight[];
	thoughts: Thought[];
}

/* ───────────── 校验 ───────────── */

/**
 * 校验失败：整份文件不可用。
 *
 * 只在**顶层结构**出问题或**格式版本不兼容**时抛出。
 * 单条数据的脏字段不抛 —— 见 validateExportFile 的策略说明。
 */
export class ExportValidationError extends Error {
	constructor(
		message: string,
		readonly path: string,
	) {
		super(message);
		this.name = 'ExportValidationError';
	}
}

function fail(path: string, message: string): never {
	throw new ExportValidationError(message, path);
}

type Warn = (message: string) => void;

function isRecord(v: unknown): v is Record<string, unknown> {
	return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function describe(v: unknown): string {
	if (v === null) return 'null';
	if (v === undefined) return 'undefined';
	if (Array.isArray(v)) return `数组（长度 ${v.length}）`;
	if (typeof v === 'object') return '对象';
	if (typeof v === 'string') return v === '' ? '空字符串' : `字符串 ${JSON.stringify(v.slice(0, 20))}`;
	return `${typeof v} ${String(v)}`;
}

/** 可选字符串。类型不对就丢弃并告警 */
function optStr(o: Record<string, unknown>, key: string, path: string, warn: Warn): string | undefined {
	const v = o[key];
	if (v === undefined || v === null) return undefined;
	if (typeof v !== 'string') {
		warn(`${path}.${key} 应为字符串，实际是 ${describe(v)}，已忽略`);
		return undefined;
	}
	return v;
}

function optNum(o: Record<string, unknown>, key: string, path: string, warn: Warn): number | undefined {
	const v = o[key];
	if (v === undefined || v === null) return undefined;
	if (typeof v !== 'number' || !Number.isFinite(v)) {
		warn(`${path}.${key} 应为有限数字，实际是 ${describe(v)}，已忽略`);
		return undefined;
	}
	return v;
}

function optBool(o: Record<string, unknown>, key: string, path: string, warn: Warn): boolean | undefined {
	const v = o[key];
	if (v === undefined || v === null) return undefined;
	if (typeof v !== 'boolean') {
		warn(`${path}.${key} 应为布尔值，实际是 ${describe(v)}，已忽略`);
		return undefined;
	}
	return v;
}

/** 必填有限数字。缺失时返回 null 让调用方决定跳过还是硬失败 */
function numOrNull(o: Record<string, unknown>, key: string): number | null {
	const v = o[key];
	return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

const THOUGHT_KINDS: readonly ThoughtKind[] = ['thought', 'note', 'rating'];
const SHELF_KINDS: readonly ShelfItem['kind'][] = ['ebook', 'album', 'article-collection'];

/**
 * 校验并归一化数据文件。
 *
 * ── 策略：局部脏数据跳过，只有结构性问题才拒绝 ──
 * 一条脏划线不该让另外 100 本书全部同步不了 —— 那是用户最不想看到的结果。
 * 因此：
 *
 * - **硬失败**：顶层不是对象、schemaVersion 缺失或不兼容、shelf/books 类型错。
 *   这些情况下整份文件都无法解释，勉强解析只会产出垃圾笔记。
 * - **跳过 + 警告**：单本书、单条划线、单条想法、单个可选字段有问题。
 *   跳过的那条会明确记进 warnings，设置页会原文展示出来。
 *
 * ── 为什么校验在插件侧 ──
 * 插件不知道这个文件是谁写的：可能是脚本、可能是手改的、可能是别的工具产的。
 * 让写入方自己校验等于让生产者检查自己，漏一个就崩在渲染层。
 *
 * ── 绝不生成假 ID ──
 * `bookmarkId` / `reviewId` 缺失时**跳过该条**，不编造。
 * block ID 是跨版本承诺，编一个假 ID 会让已有的 `[[书#^wr-h-xxx]]`
 * 引用静默失效；而跳过只是少一条，用户能从警告里看到。
 *
 * @returns 归一化后的数据文件，以及校验过程中收集的警告
 */
export function validateExportFile(raw: unknown): { file: ExportFile; warnings: string[] } {
	if (!isRecord(raw)) fail('$', `顶层应为对象，实际是 ${describe(raw)}`);

	const warnings: string[] = [];
	const warn: Warn = (m) => warnings.push(m);

	const version = raw.schemaVersion;
	if (typeof version !== 'number' || !Number.isFinite(version)) {
		fail('$.schemaVersion', `缺失或非数字（${describe(version)}）。这是格式版本标识，不是数据本身`);
	}
	if (version > EXPORT_SCHEMA_VERSION) {
		fail(
			'$.schemaVersion',
			`文件是 v${version}，本插件最高支持 v${EXPORT_SCHEMA_VERSION}。请升级插件，或按 v${EXPORT_SCHEMA_VERSION} 格式重写该文件`,
		);
	}
	if (version < 1) fail('$.schemaVersion', `版本 ${version} 无效`);

	if (!isRecord(raw.shelf)) fail('$.shelf', `应为对象，实际是 ${describe(raw.shelf)}`);
	if (!Array.isArray(raw.books)) fail('$.books', `应为数组，实际是 ${describe(raw.books)}`);

	const shelf: ExportShelf = {
		books: validateShelfItems(raw.shelf.books, '$.shelf.books', warn),
		albums: validateShelfItems(raw.shelf.albums, '$.shelf.albums', warn),
		articleCollection: null,
	};
	if (raw.shelf.articleCollection != null) {
		const one = validateShelfItems([raw.shelf.articleCollection], '$.shelf.articleCollection', warn);
		shelf.articleCollection = one[0] ?? null;
	}

	const books: ExportBook[] = [];
	const seen = new Set<string>();
	for (let i = 0; i < raw.books.length; i++) {
		const p = `$.books[${i}]`;
		const b = validateBook(raw.books[i], p, warn);
		if (!b) continue;
		if (seen.has(b.bookId)) {
			// 重复 bookId：保留先到的，跳过后到的。
			// 硬失败会让整份导出作废，而两条同 ID 的书本来也只能留一条。
			warn(`${p}.bookId 与前面的条目重复（${b.bookId}），已跳过`);
			continue;
		}
		seen.add(b.bookId);
		books.push(b);
	}

	const file: ExportFile = {
		schemaVersion: version,
		exportedAt: optStr(raw, 'exportedAt', '$', warn),
		generator: optStr(raw, 'generator', '$', warn),
		shelf,
		books,
		warnings: Array.isArray(raw.warnings)
			? raw.warnings.filter((w): w is string => typeof w === 'string')
			: undefined,
	};

	return { file, warnings };
}

function validateShelfItems(raw: unknown, path: string, warn: Warn): ShelfItem[] {
	if (raw === undefined || raw === null) return [];
	if (!Array.isArray(raw)) {
		warn(`${path} 应为数组，实际是 ${describe(raw)}，已忽略`);
		return [];
	}

	const out: ShelfItem[] = [];
	const seen = new Set<string>();
	for (let i = 0; i < raw.length; i++) {
		const p = `${path}[${i}]`;
		const o = raw[i];
		if (!isRecord(o)) {
			warn(`${p} 应为对象，实际是 ${describe(o)}，已跳过`);
			continue;
		}

		const bookId = o.bookId;
		if (typeof bookId !== 'string' || bookId === '') {
			warn(`${p}.bookId 缺失或非字符串（${describe(bookId)}），已跳过该条目`);
			continue;
		}
		if (seen.has(bookId)) {
			warn(`${p}.bookId 重复（${bookId}），已跳过`);
			continue;
		}

		const kind = o.kind;
		if (!SHELF_KINDS.includes(kind as ShelfItem['kind'])) {
			warn(`${p}.kind 应为 ${SHELF_KINDS.join(' | ')}，实际是 ${describe(kind)}，已跳过该条目`);
			continue;
		}
		seen.add(bookId);

		out.push({
			bookId,
			kind: kind as ShelfItem['kind'],
			title: typeof o.title === 'string' ? o.title : '',
			author: typeof o.author === 'string' ? o.author : '',
			cover: optStr(o, 'cover', p, warn),
			category: optStr(o, 'category', p, warn),
			readUpdateTime: optNum(o, 'readUpdateTime', p, warn),
			// 三个状态字段缺省取 false：宁可少展示一个状态，也不能崩
			finished: optBool(o, 'finished', p, warn) ?? false,
			secret: optBool(o, 'secret', p, warn) ?? false,
			top: optBool(o, 'top', p, warn) ?? false,
			shelves: Array.isArray(o.shelves)
				? o.shelves.filter((s): s is string => typeof s === 'string')
				: undefined,
			trackCount: optNum(o, 'trackCount', p, warn),
			readerLink: optStr(o, 'readerLink', p, warn),
			deepLink: optStr(o, 'deepLink', p, warn),
		});
	}
	return out;
}

/** 校验单本书。结构不可用时返回 null（调用方跳过并已收到警告） */
function validateBook(raw: unknown, path: string, warn: Warn): ExportBook | null {
	if (!isRecord(raw)) {
		warn(`${path} 应为对象，实际是 ${describe(raw)}，已跳过`);
		return null;
	}

	const bookId = raw.bookId;
	if (typeof bookId !== 'string' || bookId === '') {
		warn(`${path}.bookId 缺失或非字符串（${describe(bookId)}），已跳过该书`);
		return null;
	}

	// item 是必需的：没有它就不知道书名，渲染出的笔记会是个空标题。
	// 插件不自己编造书名 —— 编出来的名字会写进用户的笔记文件。
	if (!isRecord(raw.item)) {
		warn(`${path}.item 缺失或非对象（${describe(raw.item)}），已跳过该书`);
		return null;
	}
	const item = validateShelfItems([raw.item], `${path}.item`, warn)[0];
	if (!item) return null;
	if (item.bookId !== bookId) {
		warn(`${path}.item.bookId（${item.bookId}）与 ${path}.bookId（${bookId}）不一致，已跳过该书`);
		return null;
	}

	const chapters = validateArray(raw.chapters, `${path}.chapters`, warn, (o, p) => {
		const chapterUid = numOrNull(o, 'chapterUid');
		const chapterIdx = numOrNull(o, 'chapterIdx');
		if (chapterUid === null || chapterIdx === null) {
			warn(`${p} 缺少 chapterUid 或 chapterIdx，已跳过该章节`);
			return null;
		}
		return {
			chapterUid,
			chapterIdx,
			title: typeof o.title === 'string' ? o.title : '',
			level: optNum(o, 'level', p, warn),
		};
	});

	const highlights = validateArray(raw.highlights, `${path}.highlights`, warn, (o, p) => {
		// bookmarkId 是 block ID 的来源。缺失必须跳过整条，绝不编造。
		const bookmarkId = o.bookmarkId;
		if (typeof bookmarkId !== 'string' || bookmarkId === '') {
			warn(`${p}.bookmarkId 缺失或非字符串（${describe(bookmarkId)}），已跳过该划线`);
			return null;
		}
		const chapterUid = numOrNull(o, 'chapterUid');
		const createTime = numOrNull(o, 'createTime');
		if (chapterUid === null || createTime === null) {
			warn(`${p} 缺少 chapterUid 或 createTime，已跳过该划线`);
			return null;
		}
		return {
			bookmarkId,
			bookId: typeof o.bookId === 'string' && o.bookId ? o.bookId : bookId,
			chapterUid,
			markText: typeof o.markText === 'string' ? o.markText : '',
			createTime,
			range: optStr(o, 'range', p, warn),
			colorStyle: optNum(o, 'colorStyle', p, warn),
		};
	});

	const thoughts = validateArray(raw.thoughts, `${path}.thoughts`, warn, (o, p) => {
		// reviewId 同理：block ID 的来源，缺失必须跳过整条
		const reviewId = o.reviewId;
		if (typeof reviewId !== 'string' || reviewId === '') {
			warn(`${p}.reviewId 缺失或非字符串（${describe(reviewId)}），已跳过该想法`);
			return null;
		}
		const createTime = numOrNull(o, 'createTime');
		if (createTime === null) {
			warn(`${p} 缺少 createTime，已跳过该想法`);
			return null;
		}
		let kind: ThoughtKind | undefined;
		if (o.kind !== undefined) {
			if (THOUGHT_KINDS.includes(o.kind as ThoughtKind)) {
				kind = o.kind as ThoughtKind;
			} else {
				warn(`${p}.kind 应为 ${THOUGHT_KINDS.join(' | ')} 之一，实际是 ${describe(o.kind)}，已按 thought 处理`);
			}
		}

		const star = optNum(o, 'star', p, warn);

		// rating 缺 star 会在渲染层被静默丢弃 —— 校验放行的话，
		// 用户只会看到「笔记少了一条」，警告里什么都没有，极难排查。
		// 这里只警告不跳过：数据留着，渲染层自己决定要不要降级显示。
		if (kind === 'rating' && star === undefined) {
			warn(`${p}.kind 为 rating 但缺 star，这条在笔记里会被跳过`);
		}
		// rating 的 content 天然为空。写成 thought 的话渲染层会因为空正文丢掉它
		if (kind === undefined && o.content === '' && star !== undefined) {
			warn(`${p} 内容为空却带 star=${star}，看起来是评分但没标 kind="rating"，会被跳过`);
		}

		return {
			reviewId,
			bookId: typeof o.bookId === 'string' && o.bookId ? o.bookId : bookId,
			content: typeof o.content === 'string' ? o.content : '',
			kind,
			abstract: optStr(o, 'abstract', p, warn),
			range: optStr(o, 'range', p, warn),
			chapterUid: optNum(o, 'chapterUid', p, warn),
			chapterIdx: optNum(o, 'chapterIdx', p, warn),
			chapterName: optStr(o, 'chapterName', p, warn),
			createTime,
			star,
			isFinish: optBool(o, 'isFinish', p, warn),
		};
	});

	const out: ExportBook = { bookId, item, chapters, highlights, thoughts };

	if (raw.notebook !== undefined && raw.notebook !== null) {
		const n = raw.notebook;
		if (!isRecord(n)) {
			warn(`${path}.notebook 应为对象，实际是 ${describe(n)}，已忽略`);
		} else {
			const noteCount = numOrNull(n, 'noteCount');
			const reviewCount = numOrNull(n, 'reviewCount');
			const sort = numOrNull(n, 'sort');
			if (noteCount === null || reviewCount === null || sort === null) {
				warn(`${path}.notebook 缺少 noteCount / reviewCount / sort，已忽略整个 notebook`);
			} else {
				out.notebook = {
					bookId: typeof n.bookId === 'string' && n.bookId ? n.bookId : bookId,
					noteCount,
					reviewCount,
					bookmarkCount: numOrNull(n, 'bookmarkCount') ?? 0,
					readingProgress: optNum(n, 'readingProgress', `${path}.notebook`, warn),
					markedStatus: optNum(n, 'markedStatus', `${path}.notebook`, warn),
					sort,
				};
			}
		}
	}

	if (raw.progress !== undefined && raw.progress !== null) {
		const p = raw.progress;
		if (!isRecord(p)) {
			warn(`${path}.progress 应为对象，实际是 ${describe(p)}，已忽略`);
		} else {
			const progress = numOrNull(p, 'progress');
			if (progress === null) {
				warn(`${path}.progress.progress 缺失或非数字，已忽略整个 progress`);
			} else {
				out.progress = {
					bookId: typeof p.bookId === 'string' && p.bookId ? p.bookId : bookId,
					progress,
					readTime: optNum(p, 'readTime', `${path}.progress`, warn),
					updateTime: optNum(p, 'updateTime', `${path}.progress`, warn),
					finishTime: optNum(p, 'finishTime', `${path}.progress`, warn),
					chapterUid: optNum(p, 'chapterUid', `${path}.progress`, warn),
				};
			}
		}
	}

	if (raw.meta !== undefined && raw.meta !== null) {
		const m = raw.meta;
		if (!isRecord(m)) {
			warn(`${path}.meta 应为对象，实际是 ${describe(m)}，已忽略`);
		} else {
			out.meta = {
				bookId: typeof m.bookId === 'string' && m.bookId ? m.bookId : bookId,
				translator: optStr(m, 'translator', `${path}.meta`, warn),
				publisher: optStr(m, 'publisher', `${path}.meta`, warn),
				publishTime: optStr(m, 'publishTime', `${path}.meta`, warn),
				isbn: optStr(m, 'isbn', `${path}.meta`, warn),
				wordCount: optNum(m, 'wordCount', `${path}.meta`, warn),
				rating: optNum(m, 'rating', `${path}.meta`, warn),
				ratingCount: optNum(m, 'ratingCount', `${path}.meta`, warn),
				intro: optStr(m, 'intro', `${path}.meta`, warn),
			};
		}
	}

	return out;
}

/**
 * 逐条校验数组。map 返回 null 表示该条脏了、已记警告、跳过。
 * 数组本身类型错时只警告并返回空数组 —— 少一个字段不该让整本书作废。
 */
function validateArray<T>(
	raw: unknown,
	path: string,
	warn: Warn,
	map: (o: Record<string, unknown>, p: string) => T | null,
): T[] {
	if (raw === undefined || raw === null) return [];
	if (!Array.isArray(raw)) {
		warn(`${path} 应为数组，实际是 ${describe(raw)}，已忽略`);
		return [];
	}
	const out: T[] = [];
	for (let i = 0; i < raw.length; i++) {
		const p = `${path}[${i}]`;
		const o = raw[i];
		if (!isRecord(o)) {
			warn(`${p} 应为对象，实际是 ${describe(o)}，已跳过`);
			continue;
		}
		const v = map(o, p);
		if (v !== null) out.push(v);
	}
	return out;
}
