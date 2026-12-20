/**
 * Markdown 转义与格式化工具。
 *
 * 划线原文是任意文本，可能包含 Markdown 特殊字符。
 * 渲染时必须转义，否则原文里的符号会破坏笔记结构。
 *
 * 转义策略分两类：
 * - 行内敏感字符：任何位置都可能破坏渲染，一律转义。
 * - 行首敏感字符：只在行首才有语义，只在行首转义。
 *   这样正文里的连字符、句点、数字保持原样，源码可读。
 */

/** 行内敏感字符：任何位置都转义 */
const INLINE_ESCAPES: Record<string, string> = {
	'\\': '\\\\',
	'`': '\\`',
	'*': '\\*',
	_: '\\_',
	'[': '\\[',
	']': '\\]',
	'<': '\\<',
	'>': '\\>',
	'|': '\\|',
};

const INLINE_RE = /[\\`*_[\]<>|]/g;

/** 行首敏感字符：仅在行首转义 */
const LEADING_RE = /^(\s*)([#>+-])/;
/** 有序列表：行首数字后跟句点或右括号 */
const ORDERED_RE = /^(\s*)(\d+)([.)])/;

/** 转义行内敏感字符 */
export function escapeInline(text: string): string {
	return text.replace(INLINE_RE, (ch) => INLINE_ESCAPES[ch] ?? ch);
}

/**
 * 转义单行：行内字符 + 行首结构字符。
 *
 * 保证这一行在任何位置都不会被 Markdown 解析为标题、列表或引用。
 */
export function escapeLine(line: string): string {
	let out = escapeInline(line);
	out = out.replace(LEADING_RE, '$1\\$2');
	out = out.replace(ORDERED_RE, '$1$2\\$3');
	return out;
}

/**
 * 转义并转为引用块。
 *
 * 每行加 `> ` 前缀。空行保留为 `>`，避免引用块被截断。
 * 因为已在引用块内，行首的 `>` 不会引发嵌套，但仍需转义原文自带的 `>`。
 */
export function toBlockquote(text: string): string {
	const lines = text.replace(/\r\n?/g, '\n').split('\n');
	return lines.map((line) => {
		const trimmed = line.trim();
		return trimmed ? `> ${escapeLine(line)}` : '>';
	}).join('\n');
}

/**
 * 零宽与不可见字符。
 *
 * 用 \u 转义书写，禁止直接粘贴不可见字符：
 * 源码里的不可见字符无法被审阅、被编辑器归一化后会静默失效。
 */
const ZERO_WIDTH_RE = /[\u200b\u200c\u200d\u2060\ufeff]/g;

/**
 * 清理划线原文。
 *
 * - 移除零宽字符（会导致搜索失效、block 引用异常）
 * - 统一换行符
 * - 去掉首尾空白
 * - 可选：过滤图片占位符（如 [图片]）
 */
export function cleanMarkText(text: string, stripImagePlaceholders = false): string {
	let out = text
		.replace(ZERO_WIDTH_RE, '')
		.replace(/\r\n?/g, '\n')
		.trim();
	if (stripImagePlaceholders) {
		out = out
			.replace(/\[图片\]/g, '')
			.replace(/[ \t]+$/gm, '')
			.replace(/\n{3,}/g, '\n\n')
			.trim();
	}
	return out;
}

/** Unix 秒 → YYYY-MM-DD（本地时区） */
export function formatDate(unixSeconds: number): string {
	const d = new Date(unixSeconds * 1000);
	if (Number.isNaN(d.getTime())) return '';
	const y = d.getFullYear();
	const m = String(d.getMonth() + 1).padStart(2, '0');
	const day = String(d.getDate()).padStart(2, '0');
	return `${y}-${m}-${day}`;
}

/** Unix 秒 → YYYY-MM-DD HH:mm（本地时区） */
export function formatDateTime(unixSeconds: number): string {
	const d = new Date(unixSeconds * 1000);
	if (Number.isNaN(d.getTime())) return '';
	const date = formatDate(unixSeconds);
	const hh = String(d.getHours()).padStart(2, '0');
	const mm = String(d.getMinutes()).padStart(2, '0');
	return `${date} ${hh}:${mm}`;
}

/** 秒 → 「X 小时 Y 分」。不足一小时只显示分钟。 */
export function formatDuration(seconds: number): string {
	if (!Number.isFinite(seconds) || seconds < 0) return '';
	const total = Math.round(seconds);
	if (total === 0) return '0 分';
	const h = Math.floor(total / 3600);
	const m = Math.round((total % 3600) / 60);
	if (h === 0) return `${m} 分`;
	if (m === 0) return `${h} 小时`;
	return `${h} 小时 ${m} 分`;
}

/**
 * 清洗 frontmatter 字符串值。
 *
 * YAML 对含 `:` `#` `[` `{` 等字符的值敏感，统一用双引号包裹并转义。
 */
export function yamlString(value: string): string {
	return `"${String(value)
		.replace(/\\/g, '\\\\')
		.replace(/"/g, '\\"')
		.replace(/\n/g, ' ')
		.trim()}"`;
}

/** 清洗 frontmatter 数组值 */
export function yamlList(values: string[]): string {
	const clean = values.filter((v) => v && v.trim());
	if (clean.length === 0) return '[]';
	return `[${clean.map((v) => yamlString(v)).join(', ')}]`;
}

/** 文件名安全化：移除文件系统与 Obsidian 不接受的字符 */
export function safeFileName(name: string): string {
	return name
		.replace(/[\\/:*?"<>|#^[\]]/g, ' ')
		.replace(/\s+/g, ' ')
		.trim()
		.slice(0, 120) || 'untitled';
}
