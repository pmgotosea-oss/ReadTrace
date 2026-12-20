/**
 * 引用形态生成器。
 *
 * 划线面板的「复制」与「插入」最终都要产出 Markdown 文本。这段文本会进入
 * 用户的文件，因此本模块是纯函数，零 Obsidian 依赖，可在 Node 里直接测。
 *
 * ── 为什么「插入」和「复制」不能是同一份文本 ──
 *
 * Obsidian 的 block ID 是**全库唯一命名空间**。渲染层给每条划线末尾加了
 * `^wr-h-xxxxxxxx`。如果插入到用户笔记时把这一行原样带过去，同一个 ID 就会
 * 在两个文件里各注册一次，Obsidian 会把引用解析到其中一个，另一个引用静默
 * 失效 —— 这类 bug 极难排查。
 *
 * 因此：
 * - **复制**（clipboard）保留完整 block ID，用户粘贴到哪由用户决定，
 *   但粘贴进正文就是重复注册。所以我们提供两种复制形态：
 *   · `link`   —— `[[三体#^wr-h-xxx]]`，用于引用，不携带 ID 本身
 *   · `embed`  —— `![[三体#^wr-h-xxx]]`，用于嵌入，同样不携带 ID 本身
 *   两者都只是**指向** ID，不声明 ID，安全。
 * - **插入**（editor）只产出引用块正文，**绝不输出 `^id` 行**。
 *
 * 想在用户文件里声明 block ID 的用户，自己写 `^自己的id` 即可 ——
 * 命名空间归用户，不归插件。
 */

import { cleanMarkText, escapeLine, formatDate, toBlockquote } from './escape';

/** 引用目标：哪本书的哪个 block */
export interface RefTarget {
	/** 生成层文件的 wikilink 目标（不含 `[[]]`，不含扩展名） */
	note: string;
	/** block ID，不含前导 `^` */
	blockId: string;
}

/** 引用形态 */
export type RefForm =
	/** `[[三体#^wr-h-xxx]]` —— 链接到划线 */
	| 'link'
	/** `![[三体#^wr-h-xxx]]` —— 嵌入划线原文 */
	| 'embed';

/** 一条可引用的内容：划线或想法 */
export interface RefSource {
	/** 原文，已清洗 */
	text: string;
	/** 所属书名 */
	bookTitle: string;
	/** 作者，用于 Callout 副标题 */
	author?: string;
	/** 创建时间，Unix 秒 */
	createTime: number;
	/** 章节标题 */
	chapterTitle?: string;
}

/** wikilink 目标里的特殊字符需要转义，否则 `]]` 会提前闭合链接 */
function escapeLinkTarget(target: string): string {
	return target.replace(/[[\]|#^]/g, ' ').replace(/\s+/g, ' ').trim();
}

/** 构造 `[[note#^blockId]]` 或 `![[note#^blockId]]` */
export function buildRefLink(target: RefTarget, form: RefForm): string {
	const note = escapeLinkTarget(target.note);
	const id = target.blockId.replace(/[^A-Za-z0-9-]/g, '');
	if (!note || !id) return '';
	const body = `[[${note}#^${id}]]`;
	return form === 'embed' ? `!${body}` : body;
}

/**
 * Callout 引用。
 *
 * 产出形如：
 *
 * ```
 * > [!quote] 2026-12-14 · 三体
 * > 原文第一行
 * > 原文第二行
 * ```
 *
 * 注意：**末尾没有 `^blockId` 行**。插入到用户文件时声明 ID 会与生成层
 * 里的同 ID 冲突，见模块头注释。
 *
 * @param opts.showChapter 是否在 Callout 标题里带上章节名
 */
export function buildCalloutRef(
	source: RefSource,
	target: RefTarget,
	opts: { showChapter?: boolean; linkBack?: boolean } = {},
): string {
	const text = cleanMarkText(source.text);
	if (!text) return '';

	const parts: string[] = [formatDate(source.createTime), source.bookTitle];
	if (opts.showChapter && source.chapterTitle) parts.push(source.chapterTitle);
	const title = parts.filter(Boolean).join(' · ');

	const out: string[] = [`> [!quote] ${escapeLine(title)}`];
	out.push(toBlockquote(text));

	// 可选：附一条回链，方便从摘录跳回生成层
	if (opts.linkBack) {
		const link = buildRefLink(target, 'link');
		if (link) out.push('>', `> 来源：${link}`);
	}

	return out.join('\n');
}

/**
 * 纯引用块（无 Callout 容器）。
 *
 * 产出 `> 原文`，同样**不含 `^blockId` 行**。
 */
export function buildPlainQuote(source: RefSource): string {
	const text = cleanMarkText(source.text);
	if (!text) return '';
	return toBlockquote(text);
}

/**
 * 插入到光标处时在文本前后补空行，避免与已有内容粘成一行。
 *
 * @param before 光标前一个字符
 * @param after  光标后一个字符
 */
export function withBreathingRoom(text: string, before: string, after: string): string {
	if (!text) return '';
	const needLead = before !== '' && before !== '\n';
	const needTrail = after !== '' && after !== '\n';
	return `${needLead ? '\n\n' : ''}${text}${needTrail ? '\n\n' : ''}`;
}
