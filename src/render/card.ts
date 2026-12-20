/**
 * 提升为永久笔记。
 *
 * 这是划线变成知识资产的唯一路径：摘抄只是副本，只有经过自己的重写，
 * 一条划线才真正长成自己的知识。所以这个动作的产出必须「对用户友好」：
 * - 文件已经在 `划线卡片/` 里，**绝不覆盖**，只打开。
 * - frontmatter 带来源，Obsidian 的属性面板与 Dataview 都能直接用。
 * - 正文用 block 引用回指生成层，原文改动时永久笔记里的引用自动跟随。
 *
 * 本模块是纯函数，只负责「该写什么、写到哪」。真正的 I/O 在 vault/io.ts。
 */

import { cleanMarkText, formatDate, safeFileName, toBlockquote, yamlString } from '../render/escape';
import type { RefSource, RefTarget } from '../render/refs';
import { buildRefLink } from '../render/refs';

/** 永久笔记的 frontmatter 键（对外契约，跨版本稳定） */
export const CARD_FRONTMATTER_KEYS = [
	'type',
	'source_book',
	'source_block',
	'source_chapter',
	'source_date',
	'created',
] as const;

/** 永久笔记的 type 值 */
export const CARD_TYPE_VALUE = 'weread-card';

/** 默认目录 */
export const DEFAULT_CARDS_FOLDER = '划线卡片';

export interface CardInput {
	source: RefSource;
	target: RefTarget;
	/** 用户给这张卡片起的标题；留空则从原文截一句 */
	title?: string;
	/** 已有同名文件时追加的序号 */
	seq?: number;
}

/**
 * 从原文截一个标题。
 *
 * 不做语义处理，只做机械截断：取第一句，截到 24 字以内。
 * 标题质量由用户自己改 —— 插件不该假装懂内容。
 */
export function deriveCardTitle(text: string): string {
	const clean = cleanMarkText(text).replace(/\s+/g, ' ');
	if (!clean) return '未命名划线';
	// 优先在句读处断开
	const m = /^.{4,40}?[。！？；.!?;]/.exec(clean);
	let base = (m ? m[0] : clean).replace(/[。！？；.!?;，,、\s]+$/, '');
	if (base.length > 24) base = base.slice(0, 24);
	return base || '未命名划线';
}

/** 生成永久笔记文件名（不含扩展名） */
export function cardFileName(title: string, seq = 0): string {
	const base = safeFileName(title);
	return seq > 0 ? `${base} ${seq}` : base;
}

/**
 * 渲染永久笔记内容。
 *
 * 结构固定：
 * ```
 * ---
 * type: weread-card
 * source_book: "[[三体]]"
 * source_block: wr-h-3f8a2c1d
 * source_chapter: 第一章 疯狂年代
 * source_date: 2026-12-14
 * created: 2026-12-15
 * ---
 *
 * # 标题
 *
 * > 原文
 *
 * 来源：[[三体#^wr-h-3f8a2c1d]]
 *
 * ## 我的想法
 * ```
 *
 * 「我的想法」留空 —— 插件不生成任何替用户思考的内容。
 */
export function renderCard(input: CardInput, today: string): string {
	const { source, target } = input;
	const title = (input.title ?? '').trim() || deriveCardTitle(source.text);
	const text = cleanMarkText(source.text);

	const link = buildRefLink(target, 'link');
	const fm: string[] = [
		'---',
		`type: ${CARD_TYPE_VALUE}`,
		`source_book: ${yamlString(`[[${target.note}]]`)}`,
		`source_block: ${yamlString(target.blockId)}`,
	];
	if (source.chapterTitle) fm.push(`source_chapter: ${yamlString(source.chapterTitle)}`);
	const srcDate = formatDate(source.createTime);
	if (srcDate) fm.push(`source_date: ${srcDate}`);
	fm.push(`created: ${today}`, '---');

	const body: string[] = [`# ${title}`, ''];
	if (text) {
		body.push(toBlockquote(text), '');
	}
	if (link) body.push(`来源：${link}`, '');
	body.push('## 我的想法', '', '');

	return fm.concat(body).join('\n');
}

/**
 * 找出不与现有文件冲突的文件名。
 *
 * @param existing 目标目录里已有文件的基名集合（不含扩展名）
 */
export function resolveCardName(title: string, existing: Set<string>): string {
	const base = cardFileName(title);
	if (!existing.has(base)) return base;
	for (let seq = 2; seq < 1000; seq++) {
		const candidate = cardFileName(title, seq);
		if (!existing.has(candidate)) return candidate;
	}
	// 理论上到不了这里；真撞了 999 个同名就用时间戳兜底
	return `${base} ${Date.now()}`;
}
