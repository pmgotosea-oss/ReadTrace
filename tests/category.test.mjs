/**
 * 分类切分的测试。
 *
 * 核心不变式：
 * 1. 微信读书实测的 `-` 分隔形态必须切对 —— 只认 `/` 会让筛选下拉冒出 94 个「类」。
 * 2. 名称自带的 ASCII 连字符绝不能切 —— `Self-Help` 砍成 `Self` 是静默的数据损坏。
 * 3. 非字符串输入不抛 —— 这个函数服务整个书架视图，崩了就整屏消失。
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { categorySplitIndex, primaryCategory } from './.build/category.mjs';

/** 实测 102 本书架条目的 31 个不同 category（全部「汉字-汉字」且恰好 1 个连字符） */
const REAL_CATEGORIES = [
	'个人成长-人在职场', '个人成长-人生哲学', '个人成长-励志成长', '个人成长-沟通表达', '个人成长-认知思维',
	'人物传记-娱乐明星',
	'历史-世界史', '历史-中国古代', '历史-历史小说', '历史-历史读物',
	'哲学宗教-思维科学',
	'心理-心理学应用', '心理-心理学研究', '心理-社会心理学', '心理-认知与行为',
	'政治军事-军事',
	'教育学习-考试',
	'文学-外国文学',
	'漫画-科普漫画',
	'男生小说-仙侠武侠',
	'社会文化-法律', '社会文化-社科',
	'精品小说-武侠小说', '精品小说-社会小说', '精品小说-科幻小说',
	'经济理财-商业', '经济理财-理财', '经济理财-管理', '经济理财-财经',
	'计算机-理论知识', '计算机-计算机综合',
];

test('实测 31 个 category 全部切出正确的一级分类', () => {
	for (const cat of REAL_CATEGORIES) {
		const top = primaryCategory(cat);
		assert.ok(top.length > 0, `${cat} 切出了空串`);
		assert.ok(!top.includes('-'), `${cat} 一级分类里残留连字符: ${top}`);
		assert.ok(cat.startsWith(top), `${cat} 的一级分类 ${top} 不是原串前缀`);
	}
	// 归并后恰好是实测的 14 个一级分类
	const tops = new Set(REAL_CATEGORIES.map(primaryCategory));
	assert.equal(tops.size, 14);
	assert.deepEqual(
		[...tops].sort(),
		[
			'个人成长', '人物传记', '历史', '哲学宗教', '心理', '政治军事', '教育学习',
			'文学', '漫画', '男生小说', '社会文化', '精品小说', '经济理财', '计算机',
		].sort(),
	);
});

test('切分位置恰好落在连字符上', () => {
	assert.equal(categorySplitIndex('经济理财-商业'), 4);
	assert.equal(categorySplitIndex('文学/科幻'), 2);
	assert.equal(categorySplitIndex('经济理财'), -1);
});

test('演示数据的 / 形态仍然兼容', () => {
	assert.equal(primaryCategory('文学/科幻'), '文学');
	assert.equal(primaryCategory('  文学 / 科幻  '), '文学');
	assert.equal(primaryCategory('经济/宏观'), '经济');
});

test('名称自带的 ASCII 连字符不切', () => {
	// 两侧任一侧是 ASCII 字母数字 → 连字符属于名称
	assert.equal(primaryCategory('Self-Help'), 'Self-Help');
	assert.equal(primaryCategory('Sci-Fi'), 'Sci-Fi');
	assert.equal(primaryCategory('GPT-4'), 'GPT-4');
	assert.equal(primaryCategory('A-B-C'), 'A-B-C');
	assert.equal(primaryCategory('a-b'), 'a-b');
	// 一侧是 ASCII、另一侧是汉字：仍不切，宁可整串保留也不猜
	assert.equal(primaryCategory('C++-入门'), 'C++-入门');
});

test('多级分类取最靠前的一级', () => {
	assert.equal(primaryCategory('汉字-汉字-三级'), '汉字');
	// / 与 - 混用时取靠前的
	assert.equal(primaryCategory('经济/宏观-数据'), '经济');
	assert.equal(primaryCategory('经济-宏观/数据'), '经济');
});

test('空与畸形输入不抛，且不返回空一级分类', () => {
	for (const v of [undefined, null, 0, 123, {}, [], true, () => {}]) {
		assert.equal(primaryCategory(v), '', `${String(v)} 应返回空串`);
	}
	assert.equal(primaryCategory(''), '');
	assert.equal(primaryCategory('   '), '');
	// 分隔符在首尾：一级分类会切空，此时整串返回而不是空串
	assert.equal(primaryCategory('-商业'), '-商业');
	assert.equal(primaryCategory('商业-'), '商业-');
	assert.equal(primaryCategory('--'), '--');
	assert.equal(primaryCategory('-'), '-');
});

test('中文书名/分类名里的全角连字符不受影响', () => {
	// 全角连字符（U+FF0D）不是分隔符
	assert.equal(primaryCategory('经济理财－商业'), '经济理财－商业');
	// 破折号（U+2014）也不是
	assert.equal(primaryCategory('经济理财—商业'), '经济理财—商业');
});
