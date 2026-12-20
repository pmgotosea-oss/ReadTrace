/**
 * 书架布局：封面墙 / 书脊墙 / 列表三种视图的纯计算部分。
 *
 * 零 Obsidian 依赖，因此可在 Node 里测试。
 * 视图层只调这里的函数算出的数值，不自己拼 CSS 变量。
 *
 * ── 为什么书脊模式不渲染封面图 ──
 * 真实书架上你看到的是书脊，不是封面。早期版本把封面图塞进 34px 书脊，
 * 竖排书名压在封面图案上完全读不出 —— 那是实现错误，不是方案的取舍。
 * 正确形态：纯色底 + 竖排书名，悬停才淡入封面。
 *
 * ── 为什么色相取自分类 ──
 * 同分类的书脊颜色相近，书架上自然成组，等于免费获得一层信息。
 * 无分类的书落中性灰（饱和度 6%），不抢占色相，避免「随便什么颜色」变成噪声。
 *
 * ── 铁律 ──
 * 零硬编码色值。色相/饱和度/亮度全部以 CSS 变量形式交给样式表，
 * 样式表再用 hsl() 组合，因此明暗主题各自取亮度，换主题不塌。
 */

import { primaryCategory } from '../util/category';
import { fnv1a32 } from '../util/hash';

/** 书架视图模式 */
export type ShelfViewMode = 'wall' | 'spine' | 'list';

/** 封面墙密度档位：封面宽度（px） */
export type WallDensity = 'large' | 'medium' | 'small';

/** 书脊宽度档位（px） */
export type SpineWidth = 'narrow' | 'standard' | 'wide';

/** 封面墙密度 → 封面宽度 */
export const WALL_WIDTH: Record<WallDensity, number> = {
	large: 180,
	medium: 140,
	small: 100,
};

/** 书脊宽度档位 → 书脊宽度 */
export const SPINE_WIDTH: Record<SpineWidth, number> = {
	narrow: 28,
	standard: 34,
	wide: 42,
};

/**
 * 书高四档（px）。
 *
 * 真实书架上书高是参差的。全用同一高度会像一排牙签。
 * 按 bookId hash 落档，保证同一本书在任何设备上高度一致。
 */
export const SPINE_HEIGHTS = [216, 198, 208, 188] as const;

/** 悬停展开时的统一书高。必须 >= 最高档，否则封面上下会被裁。 */
export const SPINE_EXPANDED_HEIGHT = 216;

/** 悬停展开时的宽度（px） */
export const SPINE_EXPANDED_WIDTH = 118;

/**
 * 分类 → 色相（0-360）。
 *
 * 键是**微信读书的一级分类**（实测 102 本书架条目的 14 个一级分类），
 * 不是凭想象列的分类名。演示数据用的是另一套（`文学` `经济` 等），
 * 一并保留 —— 两套都不冲突，各自命中各自的色相。
 *
 * 未列出的分类走 hash 落灰阶，不猜色相 —— 猜错的颜色比没有颜色更有害。
 * 新增分类时**先确认它真的出现在回包里**，不要预防性添加。
 */
const CATEGORY_HUE: Record<string, number> = {
	// ── 微信读书实测一级分类 ──
	经济理财: 152,
	历史: 38,
	个人成长: 88,
	心理: 282,
	精品小说: 12,
	漫画: 320,
	社会文化: 178,
	计算机: 212,
	政治军事: 8,
	男生小说: 24,
	文学: 12,
	人物传记: 28,
	教育学习: 196,
	哲学宗教: 258,
	// ── 演示数据使用的分类名 ──
	经济: 152,
	文章: 320,
	哲学: 258,
	科学: 178,
	传记: 28,
	社会: 88,
	艺术: 330,
	商业: 128,
};

/** 书脊配色 */
export interface SpineTone {
	/** 色相 0-360 */
	hue: number;
	/** 饱和度百分比 */
	saturation: number;
	/** 亮度百分比。样式表会按明暗主题覆盖，此值仅作回退。 */
	lightness: number;
	/** 是否有分类（false 表示落灰阶） */
	fromCategory: boolean;
}

/** 分类色相；无分类返回 null */
export function categoryHue(category?: string): number | null {
	if (!category) return null;
	const top = primaryCategory(category);
	if (!top) return null;
	return CATEGORY_HUE[top] ?? null;
}

/**
 * 计算书脊配色。
 *
 * 有分类 → 分类色相 + 34% 饱和度（饱和但不刺眼）。
 * 无分类 → hash 落色相但饱和度只给 6%，视觉上就是中性灰。
 */
export function spineTone(category: string | undefined, bookId: string): SpineTone {
	const hue = categoryHue(category);
	if (hue !== null) {
		return { hue, saturation: 34, lightness: 44, fromCategory: true };
	}
	return {
		hue: fnv1a32(bookId) % 360,
		saturation: 6,
		lightness: 42,
		fromCategory: false,
	};
}

/** 书脊高度（px）。按 bookId hash 落四档，同一本书跨设备一致。 */
export function spineHeight(bookId: string): number {
	const idx = fnv1a32(`spine-h:${bookId}`) % SPINE_HEIGHTS.length;
	return SPINE_HEIGHTS[idx];
}

/**
 * 书名长度分档，用于竖排字号压缩。
 *
 * 竖排能装下的字数 ≈ (书高 - 上下留白) / 字号。
 * 最短档 188px 减去 32px 留白 = 156px，12px 字号约装 13 字。
 * 超过就逐级降字号，而不是被压边线裁掉。
 */
export function spineTitleClass(title: string): '' | 'is-long' | 'is-xlong' {
	const n = Array.from(title).length;
	if (n > 13) return 'is-xlong';
	if (n > 9) return 'is-long';
	return '';
}

/**
 * 提升封面规格：把 s_ 换成 t6_。
 *
 * 微信读书封面 CDN 的真实形态：
 *   https://cdn.weread.qq.com/weread/cover/{prefix}/{bookId}/{spec}_{bookId}.jpg
 *   s_  = 70×101（接口默认给的，缩到指甲盖大，很糊）
 *   t5_ = 214×309
 *   t6_ = 250×361
 *
 * prefix 不可猜测（实测 9 种拼接形态全部 404，真实值为 27/ 8/ 12/YueWen_ 96/cpPlatform_
 * 这类无规律值），因此只能原样保留 URL 里已有的 prefix，只替换规格段。
 *
 * 已经是 t6_/t5_ 的、规格段不认识的、URL 形态不匹配的 —— 一律原样返回。
 * 宁可糊一点也不返回一个 404 的地址。
 */
export function upgradeCoverSpec(url: string): string {
	if (!url) return url;
	// 只处理 weread CDN 的 cover 路径
	const m = url.match(/^(https:\/\/cdn\.weread\.qq\.com\/weread\/cover\/[^/]+\/[^/]+\/)s_([^/?#]+\.jpg)([?#].*)?$/);
	if (!m) return url;
	return `${m[1]}t6_${m[2]}${m[3] ?? ''}`;
}

/** 书脊墙的分组 */
export interface SpineGroup<T> {
	key: string;
	label: string;
	cards: T[];
}

/** 分组用的最小书信息：书脊墙按阅读状态分组 */
export interface SpineGroupable {
	status: 'unread' | 'reading' | 'finished';
}

/** 书脊墙分组顺序：与阅读行为一致 —— 在读优先，未读垫底 */
export const SPINE_GROUP_ORDER: Array<{ key: 'reading' | 'finished' | 'unread'; label: string }> = [
	{ key: 'reading', label: '在读' },
	{ key: 'finished', label: '读完' },
	{ key: 'unread', label: '未读' },
];

/**
 * 按阅读状态分组，空组不产出。
 *
 * 组内顺序由调用方决定（排序已在筛选层完成），这里只做分组，不重排。
 */
export function groupByStatus<T extends SpineGroupable>(
	cards: T[],
): Array<SpineGroup<T>> {
	const out: Array<SpineGroup<T>> = [];
	for (const g of SPINE_GROUP_ORDER) {
		const list = cards.filter((c) => c.status === g.key);
		if (list.length) out.push({ key: g.key, label: g.label, cards: list });
	}
	return out;
}

/** 视图模式的展示名 */
export const VIEW_MODE_LABEL: Record<ShelfViewMode, string> = {
	wall: '封面墙',
	spine: '书脊墙',
	list: '列表',
};

/** 归一化视图模式，容忍旧版本 data.json 里的脏值 */
export function normalizeViewMode(raw: unknown): ShelfViewMode {
	if (raw === 'wall' || raw === 'spine' || raw === 'list') return raw;
	return 'wall';
}

/** 归一化封面墙密度 */
export function normalizeWallDensity(raw: unknown): WallDensity {
	if (raw === 'large' || raw === 'medium' || raw === 'small') return raw;
	return 'medium';
}

/** 归一化书脊宽度 */
export function normalizeSpineWidth(raw: unknown): SpineWidth {
	if (raw === 'narrow' || raw === 'standard' || raw === 'wide') return raw;
	return 'standard';
}
