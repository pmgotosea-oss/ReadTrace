/**
 * 领域类型。
 *
 * 约定：
 * - 所有来自微信读书的字段都保留原始类型（时间戳为 Unix 秒，时长为秒）。
 * - 渲染层负责格式化为人类可读文本，领域层不做任何单位转换。
 * - 「bookmark」在本项目语境下只指划线（高亮原文）。微信读书的书签无法导出内容，
 *   只保留数量字段 bookmarksCount。
 */

/** 书籍条目类型：电子书 / 有声书专辑 / 文章收藏入口 */
export type ShelfItemKind = 'ebook' | 'album' | 'article-collection';

/** 阅读状态 */
export type ReadStatus = 'unread' | 'reading' | 'finished';

/** 书架条目（来自 /shelf/sync 的 books[] 与 albums[] 归一化结果） */
export interface ShelfItem {
	bookId: string;
	kind: ShelfItemKind;
	title: string;
	author: string;
	cover?: string;
	category?: string;
	/** 最近阅读时间，Unix 秒 */
	readUpdateTime?: number;
	/** 是否读完（微信读书原始字段 finishReading === 1） */
	finished: boolean;
	/** 是否私密（secret === 1） */
	secret: boolean;
	/** 是否置顶 */
	top: boolean;
	/** 所属书单名称 */
	shelves?: string[];
	/** 有声书集数（仅 album） */
	trackCount?: number;
	/** 阅读器跳转链接。必须使用数据源给出的值，禁止自行拼接。 */
	readerLink?: string;
	/** 详情页链接。必须使用数据源给出的值，禁止自行拼接。 */
	deepLink?: string;
}

/** 书籍扩展元数据（来自 /book/info，按需补全） */
export interface BookMeta {
	bookId: string;
	translator?: string;
	publisher?: string;
	/** 出版时间，YYYY-MM-DD */
	publishTime?: string;
	isbn?: string;
	wordCount?: number;
	/** 评分，百分制 */
	rating?: number;
	ratingCount?: number;
	intro?: string;
}

/** 阅读进度（来自 /book/getprogress） */
export interface BookProgress {
	bookId: string;
	/** 0-100 的整数。1 表示 1%，不是 100%。 */
	progress: number;
	/** 累计阅读时长，秒 */
	readTime?: number;
	/** 最后阅读时间，Unix 秒 */
	updateTime?: number;
	/** 读完时间，Unix 秒。仅 progress === 100 时存在。 */
	finishTime?: number;
	chapterUid?: number;
}

/** 章节信息（来自 /book/bookmarklist 的 chapters[]） */
export interface Chapter {
	chapterUid: number;
	chapterIdx: number;
	title: string;
	/** 目录层级，1 为一级标题 */
	level?: number;
}

/** 划线（来自 /book/bookmarklist） */
export interface Highlight {
	/** 微信读书 bookmarkId，全局唯一且稳定，是 block ID 的来源 */
	bookmarkId: string;
	bookId: string;
	chapterUid: number;
	markText: string;
	/** 创建时间，Unix 秒 */
	createTime: number;
	/** 位置范围，如 "2959-3007"。用于与想法配对。 */
	range?: string;
	/** 划线颜色样式，保留原始值 */
	colorStyle?: number;
}

/**
 * 想法的类型。
 *
 * ── 为什么需要这个字段 ──
 * 网关 `/review/list/mine` 的 `type` 有两个实测取值，语义完全不同：
 *
 * - `thought`（type=1）—— 针对一段原文的想法。177 条样本**全部**有 `abstract` 与
 *   `range`，range 跨度中位 88。现有配对逻辑（chapterUid + range 相等）就是为它设计的。
 * - `note`（type=4）—— 挂在插图/图片位置上的个人备注。8 条样本 `abstract` 恒为空串、
 *   range 跨度**恒为 1**、`content` 是短标题（如「产品决策表」）。
 *   实测它会与 `[插图]` 划线的 range 完全相同（3/8 命中），因此会被现有逻辑
 *   挂到插图划线下面 —— 这个挂载本身是对的，但必须让渲染层知道它不是「对原文的想法」，
 *   否则用户读到「[插图]」+「产品决策表」会以为备注是插图内容的转述。
 * - `rating`（type=4 且 content 为空）—— 纯评分。实测 `star` 是**百分制**（100 = 5 星），
 *   与文档写的「0-5，-1 无评分」不符。无 content、无 chapterUid、无 range。
 *
 * 不给 `kind` 的话，`rating` 会被渲染层的 `if (!content) return ''` 静默丢弃，
 * 导致 reviewCount 与实际渲染条数对不上，用户以为丢数据了。
 *
 * 缺省为 `thought`：老数据、演示数据、以及任何未标注 kind 的来源都按原行为处理。
 */
export type ThoughtKind = 'thought' | 'note' | 'rating';

/** 想法 / 点评（来自 /review/list/mine） */
export interface Thought {
	reviewId: string;
	bookId: string;
	content: string;
	/**
	 * 想法类型。缺省视为 `thought`。
	 * 字段名与取值由写入方决定，插件侧不做接口字段名映射。
	 */
	kind?: ThoughtKind;
	/** 想法对应的划线原文。仅划线想法有值。 */
	abstract?: string;
	/** 划线原文位置范围。用于与划线配对。 */
	range?: string;
	chapterUid?: number;
	chapterIdx?: number;
	chapterName?: string;
	/** 创建时间，Unix 秒 */
	createTime: number;
	/**
	 * 评分。**百分制 0-100**（实测 100 = 满分），不是文档说的 0-5。
	 * 仅 `kind === 'rating'` 时有值；划线想法实测恒无此字段。
	 */
	star?: number;
	/**
	 * 是否读完。
	 *
	 * 实测 `/review/list/mine` 的 188 条样本里**该字段一次都没出现**，
	 * 文档说「书评时有值」与实际不符。保留字段是为了兼容未来网关补上它，
	 * 但当前不要指望它 —— 判定「读完」请用 BookProgress.progress === 100。
	 */
	isFinish?: boolean;
}

/** 笔记概览条目（来自 /user/notebooks） */
export interface NotebookEntry {
	bookId: string;
	/** 划线数（接口字段名为 noteCount，容易误读，不是总笔记数） */
	noteCount: number;
	/** 想法/点评数（接口字段名为 reviewCount，已包含个人书评） */
	reviewCount: number;
	/** 书签数。仅数量，无内容可导出。 */
	bookmarkCount: number;
	readingProgress?: number;
	markedStatus?: number;
	/** 排序值，用于游标分页 */
	sort: number;
}

/** 单本书的完整数据包：渲染一篇文章所需的全部输入 */
export interface BookPayload {
	item: ShelfItem;
	meta?: BookMeta;
	progress?: BookProgress;
	chapters: Chapter[];
	highlights: Highlight[];
	thoughts: Thought[];
	notebook?: NotebookEntry;
}

/** 内容指纹：任一字段变化即需重新拉取该书详情 */
export interface Fingerprint {
	bookId: string;
	noteCount: number;
	reviewCount: number;
	bookmarkCount: number;
	/** 最近笔记时间排序值 */
	sort: number;
	readUpdateTime?: number;
	finished: boolean;
	progress?: number;
}

/** 本地索引中的单书记录 */
export interface BookIndexRecord {
	bookId: string;
	/** 生成层文件路径。文件被重命名/移动后按 weread_id 重新定位。 */
	path: string;
	fingerprint: string;
	/** 渲染结果的哈希，用于幂等写入判定 */
	contentHash: string;
	noteCount: number;
	reviewCount: number;
	bookmarkCount: number;
	progress?: number;
	readTime?: number;
	readUpdateTime?: number;
	/** 上次同步时间，ISO 8601 */
	lastSyncAt?: string;
	state: 'synced' | 'pending' | 'failed' | 'local-modified';
	/** 上次失败原因，state === 'failed' 时有值 */
	error?: string;
}

/** 本地索引。缓存而非真源，可从 Markdown 重建。 */
export interface LocalIndex {
	schemaVersion: number;
	books: Record<string, BookIndexRecord>;
	cursors: Record<string, unknown>;
	/** 最近同步日志，环形缓冲 */
	syncLogs: SyncLogEntry[];
}

export interface SyncLogEntry {
	at: string;
	added: number;
	updated: number;
	removed: number;
	failed: number;
	notes?: string;
}

/** 回收区条目：线上已删除但本地保留的内容 */
export interface TrashedHighlight {
	bookmarkId: string;
	markText: string;
	chapterUid: number;
	/** 移入回收区的时间，Unix 秒 */
	trashedAt: number;
}

/** 模板主题标识 */
export type TemplateThemeId = 'minimal' | 'card' | 'academic';

/** 视觉密度档位 */
export type DensityLevel = 'comfortable' | 'compact';
