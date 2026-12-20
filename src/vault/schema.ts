/**
 * frontmatter 字段契约。
 *
 * 这里列出的键由插件全权管辖：每次写入都按渲染结果覆盖，
 * 渲染结果里没有的键会被删除（防止数据源不再返回某字段后残留旧值）。
 *
 * 不在此列表里的键属于用户，写入时原样保留 —— 用户在属性面板里
 * 加的 `rating_mine`、`tags`、`别名` 都不会被同步冲掉。
 */

/** 插件管辖的 frontmatter 键。顺序即「新增键追加」的顺序，保证输出确定性。 */
export const MANAGED_FRONTMATTER_KEYS = [
	'type',
	'weread_id',
	'title',
	'author',
	'cover',
	'category',
	'kind',
	'translator',
	'publisher',
	'publish_time',
	'isbn',
	'word_count',
	'rating',
	'status',
	'progress',
	'read_time',
	'last_read',
	'finish_date',
	'notes_count',
	'thoughts_count',
	'bookmarks_count',
	'shelves',
	'reader_link',
	'deep_link',
] as const;

export type ManagedKey = (typeof MANAGED_FRONTMATTER_KEYS)[number];

const MANAGED_SET: ReadonlySet<string> = new Set(MANAGED_FRONTMATTER_KEYS);

/** 判断一个键是否由插件管辖 */
export function isManagedKey(key: string): boolean {
	return MANAGED_SET.has(key);
}

/** 识别生成层文件的主键：type + weread_id 必须同时存在 */
export const TYPE_VALUE = 'weread-book';
export const WEREAD_ID_KEY = 'weread_id';
export const TYPE_KEY = 'type';
