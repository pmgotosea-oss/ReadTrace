/**
 * 生成层书籍笔记渲染。
 *
 * 核心约束：纯函数。
 *   相同 BookPayload → 完全相同的输出字符串（字节级一致）
 *
 * 这是幂等写入的前提。渲染结果中不得包含任何「当前时间」「随机值」「遍历顺序不确定」
 * 的内容。同步时间戳 sync_at 因此不写入生成层文件，只存在于本地索引中 ——
 * 否则每次同步都会改变文件内容，破坏幂等，在双同步引擎（Obsidian Sync + 云盘）
 * 环境下会触发全库比对。
 */

import type {
	BookPayload,
	Chapter,
	Highlight,
	Thought,
	ThoughtKind,
	TrashedHighlight,
} from '../types';
import { highlightBlockId, thoughtBlockId } from './blockId';
import {
	cleanMarkText,
	formatDate,
	formatDateTime,
	formatDuration,
	toBlockquote,
	yamlList,
	yamlString,
} from './escape';

/** 区域标记。第三方工具可据此解析，标记名跨版本不变。 */
export const MARKERS = {
	metaBegin: '<!-- weread:meta:begin -->',
	metaEnd: '<!-- weread:meta:end -->',
	highlightsBegin: '<!-- weread:highlights:begin -->',
	highlightsEnd: '<!-- weread:highlights:end -->',
	trashBegin: '<!-- weread:trash:begin -->',
	trashEnd: '<!-- weread:trash:end -->',
} as const;

export interface RenderOptions {
	/** 模板主题 */
	theme: 'minimal' | 'card' | 'academic';
	/** 过滤 [图片] 占位符 */
	stripImagePlaceholders: boolean;
	/** 是否写入扩展元数据（ISBN / 出版社 / 简介） */
	includeExtendedMeta: boolean;
	/** 用户层笔记的链接文本，无则不写关联行 */
	noteLink?: string;
	/** 回收区内容 */
	trashed?: TrashedHighlight[];
}

/** 划线 + 挂在其下的想法 */
interface HighlightGroup {
	highlight: Highlight;
	thoughts: Thought[];
}

/** 一个章节的内容 */
interface ChapterGroup {
	chapter: Chapter | null;
	chapterUid: number;
	groups: HighlightGroup[];
	/** 无法配对到具体划线的想法：章节点评、整本书评、无原文想法 */
	orphanThoughts: Thought[];
}

/**
 * 把划线与想法按章节分组，并配对。
 *
 * 配对规则：想法的 (chapterUid, range) 与划线的 (chapterUid, range) 同时相等。
 * 配不上的想法不丢弃，归入同章节的 orphanThoughts；
 * 连 chapterUid 都没有的（整本书评）归入 chapterUid = -1 的兜底组。
 */
function groupByChapter(
	payload: BookPayload,
	opts: RenderOptions,
): ChapterGroup[] {
	const { highlights, thoughts, chapters } = payload;

	const chapterByUid = new Map<number, Chapter>();
	for (const ch of chapters) chapterByUid.set(ch.chapterUid, ch);

	// 按 range 建立划线索引
	const highlightByKey = new Map<string, Highlight>();
	for (const h of highlights) {
		if (h.range) highlightByKey.set(`${h.chapterUid}:${h.range}`, h);
	}

	const byChapter = new Map<number, ChapterGroup>();
	const ensure = (uid: number): ChapterGroup => {
		let g = byChapter.get(uid);
		if (!g) {
			g = {
				chapter: chapterByUid.get(uid) ?? null,
				chapterUid: uid,
				groups: [],
				orphanThoughts: [],
			};
			byChapter.set(uid, g);
		}
		return g;
	};

	// 划线入组
	const groupByHighlight = new Map<string, HighlightGroup>();
	for (const h of highlights) {
		const g = ensure(h.chapterUid);
		const hg: HighlightGroup = { highlight: h, thoughts: [] };
		g.groups.push(hg);
		groupByHighlight.set(h.bookmarkId, hg);
	}

	// 想法配对
	//
	// rating 永远不参与配对：它没有 range、没有 chapterUid，uid 会落 -1，
	// 与任何划线都不可能匹配。显式跳过是为了让它稳定进兜底组，
	// 不依赖「碰巧配不上」这种隐式行为。
	for (const t of thoughts) {
		if (t.kind === 'rating') {
			ensure(-1).orphanThoughts.push(t);
			continue;
		}
		const uid = t.chapterUid ?? -1;
		if (t.range) {
			const h = highlightByKey.get(`${uid}:${t.range}`);
			if (h) {
				const hg = groupByHighlight.get(h.bookmarkId);
				if (hg) {
					// note（插图备注）会与 `[插图]` 划线的 range 完全相同（实测 3/8 命中），
					// 因此这里同样挂到划线下 —— 备注确实属于那个插图。
					// 类型区分交给渲染层的标签，不在配对阶段分流。
					hg.thoughts.push(t);
					continue;
				}
			}
		}
		ensure(uid).orphanThoughts.push(t);
	}

	// 排序：章节按 chapterIdx 升序，兜底组（-1）排最后；组内按创建时间升序
	const list = Array.from(byChapter.values());
	list.sort((a, b) => {
		const ia = a.chapter?.chapterIdx ?? (a.chapterUid === -1 ? Number.MAX_SAFE_INTEGER : Number.MAX_SAFE_INTEGER - 1);
		const ib = b.chapter?.chapterIdx ?? (b.chapterUid === -1 ? Number.MAX_SAFE_INTEGER : Number.MAX_SAFE_INTEGER - 1);
		if (ia !== ib) return ia - ib;
		return a.chapterUid - b.chapterUid;
	});
	for (const g of list) {
		g.groups.sort((a, b) => a.highlight.createTime - b.highlight.createTime);
		for (const hg of g.groups) {
			hg.thoughts.sort((a, b) => a.createTime - b.createTime);
		}
		g.orphanThoughts.sort((a, b) => a.createTime - b.createTime);
	}

	void opts;
	return list;
}

/** 章节标题文本 */
function chapterTitle(g: ChapterGroup): string {
	if (g.chapter) {
		const idx = g.chapter.chapterIdx;
		const title = g.chapter.title?.trim();
		if (title) return idx != null ? `第 ${idx} 章 · ${title}` : title;
	}
	return g.chapterUid === -1 ? '其他想法' : '未归类章节';
}

/** 渲染 frontmatter */
function renderFrontmatter(payload: BookPayload, opts: RenderOptions): string {
	const { item, meta, progress, notebook } = payload;
	const lines: string[] = ['---'];

	lines.push(`type: weread-book`);
	lines.push(`weread_id: ${yamlString(item.bookId)}`);
	lines.push(`title: ${yamlString(item.title)}`);
	lines.push(`author: ${yamlString(item.author)}`);
	if (item.cover) lines.push(`cover: ${yamlString(item.cover)}`);
	if (item.category) lines.push(`category: ${yamlString(item.category)}`);
	if (item.kind !== 'ebook') lines.push(`kind: ${yamlString(item.kind)}`);

	if (opts.includeExtendedMeta && meta) {
		if (meta.translator) lines.push(`translator: ${yamlString(meta.translator)}`);
		if (meta.publisher) lines.push(`publisher: ${yamlString(meta.publisher)}`);
		if (meta.publishTime) lines.push(`publish_time: ${yamlString(meta.publishTime)}`);
		if (meta.isbn) lines.push(`isbn: ${yamlString(meta.isbn)}`);
		if (meta.wordCount != null) lines.push(`word_count: ${meta.wordCount}`);
		if (meta.rating != null) lines.push(`rating: ${meta.rating}`);
	}

	// 阅读状态
	const status = item.finished
		? '读完'
		: progress && progress.progress > 0
			? '在读'
			: '未读';
	lines.push(`status: ${yamlString(status)}`);

	if (progress) {
		lines.push(`progress: ${progress.progress}`);
		if (progress.readTime != null) lines.push(`read_time: ${progress.readTime}`);
		if (progress.updateTime != null) {
			lines.push(`last_read: ${yamlString(formatDate(progress.updateTime))}`);
		}
		if (progress.finishTime != null) {
			lines.push(`finish_date: ${yamlString(formatDate(progress.finishTime))}`);
		}
	} else if (item.readUpdateTime != null) {
		lines.push(`last_read: ${yamlString(formatDate(item.readUpdateTime))}`);
	}

	// 笔记数量
	if (notebook) {
		lines.push(`notes_count: ${notebook.noteCount}`);
		lines.push(`thoughts_count: ${notebook.reviewCount}`);
		lines.push(`bookmarks_count: ${notebook.bookmarkCount}`);
	}

	// 书单
	if (item.shelves && item.shelves.length > 0) {
		lines.push(`shelves: ${yamlList(item.shelves)}`);
	}

	// 跳转链接：必须原样透传数据源给出的值
	if (item.readerLink) lines.push(`reader_link: ${yamlString(item.readerLink)}`);
	if (item.deepLink) lines.push(`deep_link: ${yamlString(item.deepLink)}`);

	// 用户可写字段不在此列 —— 写入时由 vault 层合并保留
	lines.push('---');
	return lines.join('\n');
}

/** 渲染头部元数据块 */
function renderMetaBlock(payload: BookPayload, opts: RenderOptions): string {
	const { item, meta, progress, notebook } = payload;
	const out: string[] = [];

	const useCallout = opts.theme !== 'minimal';
	if (useCallout) out.push('> [!info] 书籍信息');

	const facts: string[] = [];
	if (item.author) facts.push(`作者：${item.author}`);
	if (item.category) facts.push(`分类：${item.category}`);
	if (opts.includeExtendedMeta && meta?.publisher) facts.push(`出版社：${meta.publisher}`);
	if (opts.includeExtendedMeta && meta?.rating != null) facts.push(`评分：${meta.rating}`);

	const reading: string[] = [];
	if (progress) {
		reading.push(`进度 ${progress.progress}%`);
		if (progress.readTime != null) {
			reading.push(`累计 ${formatDuration(progress.readTime)}`);
		}
	}
	if (notebook) {
		reading.push(`划线 ${notebook.noteCount}`);
		reading.push(`想法 ${notebook.reviewCount}`);
		if (notebook.bookmarkCount > 0) {
			reading.push(`书签 ${notebook.bookmarkCount}`);
		}
	}

	const links: string[] = [];
	if (item.readerLink) links.push(`[打开阅读](${item.readerLink})`);
	else if (item.deepLink) links.push(`[查看详情](${item.deepLink})`);
	if (opts.noteLink) links.push(`关联笔记：${opts.noteLink}`);

	if (useCallout) {
		if (facts.length) out.push(`> ${facts.join(' · ')}`);
		if (reading.length) out.push(`> ${reading.join(' · ')}`);
		if (links.length) out.push(`> ${links.join(' · ')}`);
	} else {
		if (facts.length) out.push(facts.join(' · '));
		if (reading.length) out.push(reading.join(' · '));
		if (links.length) out.push(links.join(' · '));
	}

	return out.join('\n');
}

/**
 * 渲染单条划线（含挂载的想法）。
 *
 * 结构约束（依据 Obsidian 的 block ID 挂载规则）：
 * block ID token 会被深度搜索后挂给「包含它的那个顶层块」。
 * 因此：
 * - 划线与它的 ID 必须在同一个顶层块内，中间不能有空行
 * - 划线与想法必须是两个独立的顶层块 —— 一个块只能承载一个 ID，
 *   塞在一起会导致其中一个 ID 丢失，[[书#^wr-t-xxx]] 引用不到想法
 */
function renderHighlightGroup(
	hg: HighlightGroup,
	payload: BookPayload,
	opts: RenderOptions,
): string {
	const { highlight: h, thoughts } = hg;
	const text = cleanMarkText(h.markText, opts.stripImagePlaceholders);
	if (!text) return '';

	const out: string[] = [];
	const bid = highlightBlockId(h.bookmarkId);

	if (opts.theme === 'card') {
		// callout 标题行 + 正文续行，同处一个 blockquote
		out.push(`> [!quote] ${formatDateTime(h.createTime)}`);
		out.push(toBlockquote(text));
	} else {
		out.push(toBlockquote(text));
	}
	out.push(`> ^${bid}`);

	// 想法各自独立成块，与划线之间空一行分隔
	for (const t of thoughts) {
		const tid = thoughtBlockId(t.reviewId);
		const kind = t.kind ?? 'thought';
		out.push('');

		if (kind === 'rating') {
			// 理论上 rating 没有 range、不该配到这里。防御性处理：
			// 宁可渲染成评分行也不能丢 —— 丢了就是 reviewCount 与实际条数对不上。
			if (t.star == null) {
				out.pop();
				continue;
			}
			out.push(`> **评分**：${formatRating(t.star)}`);
			out.push(`> ^${tid}`);
			continue;
		}

		const content = cleanMarkText(t.content, opts.stripImagePlaceholders);
		if (!content) {
			// 空内容不留空行
			out.pop();
			continue;
		}
		if (opts.theme === 'minimal') {
			out.push(toBlockquote(content));
		} else {
			// note 是挂在插图位置上的备注，标签必须与「想法」区分，
			// 否则「[插图]」下面的短标题会被读成对插图内容的转述。
			out.push(`> **${KIND_LABEL[kind]}**：${escapeThoughtLine(content)}`);
		}
		out.push(`> ^${tid}`);
	}

	void payload;
	return out.join('\n');
}

/** 想法内容单行化（callout 内不适合多行） */
function escapeThoughtLine(content: string): string {
	return content
		.replace(/\n+/g, ' ')
		.replace(/[\\`*_[\]<>|]/g, (c) => `\\${c}`)
		.trim();
}

/** 想法类型。缺省视为 `thought`，保证老数据与演示数据行为不变。 */
function kindOf(t: Thought): ThoughtKind {
	return t.kind ?? 'thought';
}

/** 各类型的展示标签 */
const KIND_LABEL: Record<ThoughtKind, string> = {
	thought: '想法',
	note: '备注',
	rating: '评分',
};

/**
 * 格式化评分。
 *
 * `star` 是**百分制 0-100**（实测 100 = 满分），不是文档写的 0-5。
 * 换算成 5 星展示，保留原值在括号里 —— 换算必然有舍入，
 * 用户看到的 4 星可能是 80 也可能是 84，原值让它可核对。
 */
export function formatRating(star: number): string {
	const clamped = Math.max(0, Math.min(100, star));
	const five = Math.round(clamped / 20);
	return `${five}/5（${clamped}%）`;
}

/**
 * 渲染孤立的想法（无法配对到划线）。
 *
 * 同样遵守「一个顶层块一个 ID」：元信息放在 ID 之后的独立块里，
 * 不与想法正文挤在同一块。
 *
 * 三种类型都**必须**产出内容：
 * `rating` 的 content 天然为空，早期版本 `if (!content) return ''`
 * 会把它静默丢掉 —— 用户看到 reviewCount 说有 1 条想法，笔记里却什么都没有，
 * 只会怀疑插件丢数据。空 content 的 rating 要渲染成评分行。
 */
function renderOrphanThought(t: Thought, opts: RenderOptions): string {
	const kind = kindOf(t);
	const tid = thoughtBlockId(t.reviewId);
	const out: string[] = [];

	if (kind === 'rating') {
		// 纯评分：无正文、无章节、无 range。仍然要一个带 ID 的块，否则引用不到。
		if (t.star == null) return '';
		const line = `评分 ${formatRating(t.star)}`;
		if (opts.theme === 'card') {
			out.push(`> [!tip] ${formatDateTime(t.createTime)}`);
			out.push(`> ${line}`);
		} else {
			out.push(`> ${line}`);
		}
		out.push(`> ^${tid}`);
		return out.join('\n');
	}

	const content = cleanMarkText(t.content, opts.stripImagePlaceholders);
	if (!content) return '';

	if (opts.theme === 'card') {
		out.push(`> [!note] ${formatDateTime(t.createTime)}`);
		out.push(toBlockquote(content));
	} else {
		out.push(toBlockquote(content));
	}
	out.push(`> ^${tid}`);

	const meta: string[] = [];
	// note 是挂在插图位置上的备注，标出来避免被误读成「对原文的想法」
	if (kind === 'note') meta.push(KIND_LABEL.note);
	if (t.chapterName) meta.push(t.chapterName);
	if (t.star != null && t.star > 0) meta.push(`评分 ${formatRating(t.star)}`);
	if (meta.length > 0 && opts.theme !== 'minimal') {
		out.push('');
		out.push(`> *${meta.join(' · ')}*`);
	}

	return out.join('\n');
}

/**
 * 渲染生成层书籍笔记全文。
 *
 * 纯函数：相同输入 → 字节级相同输出。
 */
export function renderBookNote(payload: BookPayload, opts: RenderOptions): string {
	const { item } = payload;
	const out: string[] = [];

	out.push(renderFrontmatter(payload, opts));
	out.push('');
	out.push(`# ${item.title}`);
	out.push('');
	out.push(MARKERS.metaBegin);
	out.push(renderMetaBlock(payload, opts));
	out.push(MARKERS.metaEnd);
	out.push('');
	out.push(MARKERS.highlightsBegin);
	out.push('## 划线与想法');
	out.push('');

	const chapterGroups = groupByChapter(payload, opts);
	let anyContent = false;

	for (const g of chapterGroups) {
		if (g.groups.length === 0 && g.orphanThoughts.length === 0) continue;
		anyContent = true;

		out.push(`### ${chapterTitle(g)}`);
		out.push('');

		for (const hg of g.groups) {
			const rendered = renderHighlightGroup(hg, payload, opts);
			if (!rendered) continue;
			out.push(rendered);
			out.push('');
		}

		if (g.orphanThoughts.length > 0) {
			out.push('#### 其他想法');
			out.push('');
			for (const t of g.orphanThoughts) {
				const rendered = renderOrphanThought(t, opts);
				if (!rendered) continue;
				out.push(rendered);
				out.push('');
			}
		}
	}

	if (!anyContent) {
		out.push('*这本书还没有划线与想法。*');
		out.push('');
	}

	out.push(MARKERS.highlightsEnd);

	// 回收区
	if (opts.trashed && opts.trashed.length > 0) {
		out.push('');
		out.push(MARKERS.trashBegin);
		out.push('## 已从微信读书移除');
		out.push('');
		out.push(`> [!warning] 以下内容在数据源中已不存在，本地保留 ${TRASH_RETENTION_DAYS} 天后清理。`);
		out.push('');
		for (const t of opts.trashed) {
			const text = cleanMarkText(t.markText, opts.stripImagePlaceholders);
			if (!text) continue;
			out.push(toBlockquote(text));
			out.push(`> ^${highlightBlockId(t.bookmarkId)}`);
			out.push('');
		}
		out.push(MARKERS.trashEnd);
	}

	return out.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd() + '\n';
}

/** 回收区保留天数。写入 vault 层与渲染层共用。 */
export const TRASH_RETENTION_DAYS = 30;

/** 默认渲染选项 */
export const DEFAULT_RENDER_OPTIONS: RenderOptions = {
	theme: 'card',
	stripImagePlaceholders: false,
	includeExtendedMeta: false,
	trashed: [],
};
