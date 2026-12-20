/**
 * 稳定 block ID 契约。
 *
 * 对外承诺：跨版本不变。用户用 [[三体#^wr-h-3f8a2c1d]] 引用的划线，
 * 在任何后续同步、任何后续插件版本中都指向同一条内容。
 *
 * 格式约束（Obsidian block ID 规则）：
 * - 仅由字母、数字、连字符组成
 * - 长度不超过 Obsidian 的上限，因此对原始 ID 做短哈希而非直接拼接
 */

import { shortHash } from '../util/hash';

const HIGHLIGHT_PREFIX = 'wr-h-';
const THOUGHT_PREFIX = 'wr-t-';

function toBlockId(prefix: string, rawId: string): string {
	const normalized = String(rawId).trim();
	if (!normalized) return '';
	// 原始 ID 可能含非法字符，一律走哈希，保证输出恒为合法 block ID
	return prefix + shortHash(normalized);
}

/** 划线的 block ID。输入为微信读书 bookmarkId。 */
export function highlightBlockId(bookmarkId: string): string {
	return toBlockId(HIGHLIGHT_PREFIX, bookmarkId);
}

/** 想法的 block ID。输入为微信读书 reviewId。 */
export function thoughtBlockId(reviewId: string): string {
	return toBlockId(THOUGHT_PREFIX, reviewId);
}

/** 判断一个 block ID 是否由本插件生成。用于重建索引时识别本插件内容。 */
export function isPluginBlockId(blockId: string): boolean {
	const id = blockId.trim().replace(/^\^/, '');
	return id.startsWith(HIGHLIGHT_PREFIX) || id.startsWith(THOUGHT_PREFIX);
}

/** 从 block ID 判断类型 */
export function blockIdKind(blockId: string): 'highlight' | 'thought' | null {
	const id = blockId.trim().replace(/^\^/, '');
	if (id.startsWith(HIGHLIGHT_PREFIX)) return 'highlight';
	if (id.startsWith(THOUGHT_PREFIX)) return 'thought';
	return null;
}

/** 生成用于索引重建的解析正则：匹配行尾的 ^wr-h-xxxxxxxx */
export const BLOCK_ID_PATTERN = /\s\^((?:wr-h|wr-t)-[0-9a-f]{8})\s*$/;

/** 从一行文本中提取 block ID，无则返回 null */
export function extractBlockId(line: string): string | null {
	const m = BLOCK_ID_PATTERN.exec(line);
	return m ? m[1] : null;
}
