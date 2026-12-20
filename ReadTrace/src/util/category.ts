/**
 * 分类字符串切分。
 *
 * 独立成模块的原因：`render/model.ts`（筛选下拉）与 `view/shelfLayout.ts`（书脊配色）
 * 都要取一级分类。两处各自实现切分，迟早漂移成两套行为。
 * 本模块零依赖，测试可单独打包。
 */

/** 演示数据约定的分隔符。无条件切分 —— 形态明确，不存在歧义。 */
const HARD_SEPARATOR = '/';

/**
 * 微信读书网关实际使用的分隔符。
 *
 * 实测 102 本书架条目的 category 字段：`-` 命中 94 次、`/` 命中 0 次，
 * 形态如 `经济理财-商业`；31 个不同取值**全部**是「汉字-汉字」且恰好含 1 个连字符。
 *
 * 但连字符也可能是名称的一部分（`Self-Help`、`C++-入门`）。
 * 无条件切会把它们砍坏，而且砍坏是静默的 —— 筛选下拉里少一个类，书架上少一组色相，
 * 没有任何报错。因此判定必须严格：**连字符两侧最近的非空白字符都必须是汉字**才切。
 *
 * 宁可漏切（整串当作一级分类）也不错切（把名称劈开）：
 * 漏切只是分类粒度变粗，视觉与筛选仍然自洽；错切是数据损坏。
 */
const SOFT_SEPARATOR = '-';

/** 汉字（Han 脚本）。含扩展区，够覆盖全部分类用字。 */
const HAN = /\p{Script=Han}/u;

/** 某位置左侧最近的非空白字符；到头返回空串 */
function nearestBefore(text: string, index: number): string {
	for (let i = index - 1; i >= 0; i--) {
		if (!/\s/.test(text[i])) return text[i];
	}
	return '';
}

/** 某位置右侧最近的非空白字符；到头返回空串 */
function nearestAfter(text: string, index: number): string {
	for (let i = index + 1; i < text.length; i++) {
		if (!/\s/.test(text[i])) return text[i];
	}
	return '';
}

/** 连字符是否属于名称本身（一侧不是汉字即属于名称） */
function isNameHyphen(text: string, index: number): boolean {
	const before = nearestBefore(text, index);
	const after = nearestAfter(text, index);
	// 任一侧到头 → 不是分隔符（`-商业` / `商业-` 都不切）
	if (!before || !after) return true;
	return !HAN.test(before) || !HAN.test(after);
}

/**
 * 找出一级/二级分类的分界位置，找不到返回 -1。
 *
 * 规则：
 * - `/` 无条件切
 * - `-` 仅在两侧最近的非空白字符都是汉字时切
 *
 * 取最靠前的有效分界。
 */
export function categorySplitIndex(category: string): number {
	const trimmed = category.trim();
	let cut = -1;

	const slash = trimmed.indexOf(HARD_SEPARATOR);
	if (slash > 0) cut = slash;

	let dash = trimmed.indexOf(SOFT_SEPARATOR);
	while (dash > 0 && dash < trimmed.length - 1) {
		if (!isNameHyphen(trimmed, dash)) {
			if (cut < 0 || dash < cut) cut = dash;
			break;
		}
		// 这个连字符属于名称，看下一个
		dash = trimmed.indexOf(SOFT_SEPARATOR, dash + 1);
	}

	return cut;
}

/**
 * 取一级分类。
 *
 * 「文学/科幻」→「文学」、「经济理财-商业」→「经济理财」、
 * 「Self-Help」→「Self-Help」（连字符属于名称，不切）。
 *
 * 非字符串一律当空 —— 这个函数同时服务筛选下拉与书脊配色，
 * 传进一个数字就崩会让整个书架视图消失，而它本可以只返回空串。
 */
export function primaryCategory(category?: unknown): string {
	if (typeof category !== 'string') return '';
	const trimmed = category.trim();
	const cut = categorySplitIndex(trimmed);
	if (cut < 0) return trimmed;
	const head = trimmed.slice(0, cut).trim();
	// 分隔符前是空的（`-商业`）时不切，整串返回
	return head || trimmed;
}
