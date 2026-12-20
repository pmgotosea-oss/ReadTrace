/**
 * 书架布局纯函数的测试。
 *
 * 核心不变式：
 * 1. 封面规格提升绝不产出 404 —— prefix 不可猜测，只能原样保留，只换规格段。
 * 2. 布局数值跨设备一致 —— 同 bookId 在任何机器上得到同样的书高与色相。
 * 3. 脏值不穿透到视图层 —— 归一化函数把不认识的档位落回默认。
 * 4. 分类色相是信息，不是装饰 —— 无分类必须落灰阶，不抢占色相。
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
	SPINE_EXPANDED_HEIGHT,
	SPINE_HEIGHTS,
	SPINE_WIDTH,
	WALL_WIDTH,
	categoryHue,
	groupByStatus,
	normalizeSpineWidth,
	normalizeViewMode,
	normalizeWallDensity,
	spineHeight,
	spineTitleClass,
	spineTone,
	upgradeCoverSpec,
} from './.build/shelfLayout.mjs';

/* ───────────── 封面规格提升 ───────────── */

test('s_ 规格提升为 t6_，prefix 原样保留', () => {
	const out = upgradeCoverSpec(
		'https://cdn.weread.qq.com/weread/cover/27/3300020527/s_3300020527.jpg',
	);
	assert.equal(
		out,
		'https://cdn.weread.qq.com/weread/cover/27/3300020527/t6_3300020527.jpg',
	);
});

test('复杂 prefix（含下划线与斜杠）也能正确提升', () => {
	// 真实 prefix 形如 12/YueWen_ 与 96/cpPlatform_，不是纯数字
	const a = upgradeCoverSpec(
		'https://cdn.weread.qq.com/weread/cover/12/YueWen_837008/s_YueWen_837008.jpg',
	);
	assert.equal(
		a,
		'https://cdn.weread.qq.com/weread/cover/12/YueWen_837008/t6_YueWen_837008.jpg',
	);

	const b = upgradeCoverSpec(
		'https://cdn.weread.qq.com/weread/cover/96/cpPlatform_abc/s_cpPlatform_abc.jpg',
	);
	assert.equal(
		b,
		'https://cdn.weread.qq.com/weread/cover/96/cpPlatform_abc/t6_cpPlatform_abc.jpg',
	);
});

test('已是 t6_ / t5_ 的原样返回，不重复替换', () => {
	const t6 = 'https://cdn.weread.qq.com/weread/cover/8/3300020308/t6_3300020308.jpg';
	const t5 = 'https://cdn.weread.qq.com/weread/cover/8/3300020308/t5_3300020308.jpg';
	assert.equal(upgradeCoverSpec(t6), t6);
	assert.equal(upgradeCoverSpec(t5), t5);
});

test('URL 形态不匹配时原样返回 —— 宁可糊一点也不返回 404', () => {
	const cases = [
		// 假 URL：直拼 bookId（demo 数据早期踩过的坑）
		'https://cdn.weread.qq.com/weread/cover/3300045871.jpg',
		'https://cdn.weread.qq.com/weread/cover/3300045871',
		// 非 weread CDN
		'https://example.com/cover/s_123.jpg',
		// 非 https
		'http://cdn.weread.qq.com/weread/cover/27/3300020527/s_3300020527.jpg',
		// 已是别的规格段
		'https://cdn.weread.qq.com/weread/cover/27/3300020527/b_3300020527.jpg',
		// 空串
		'',
	];
	for (const u of cases) {
		assert.equal(upgradeCoverSpec(u), u, `应原样返回：${u}`);
	}
});

test('带查询串的 URL 提升后保留查询串', () => {
	const out = upgradeCoverSpec(
		'https://cdn.weread.qq.com/weread/cover/27/3300020527/s_3300020527.jpg?v=2',
	);
	assert.equal(
		out,
		'https://cdn.weread.qq.com/weread/cover/27/3300020527/t6_3300020527.jpg?v=2',
	);
});

/* ───────────── 分类色相 ───────────── */

test('已知分类返回固定色相，同分类必然同色', () => {
	assert.equal(categoryHue('文学/科幻'), 12);
	assert.equal(categoryHue('文学/推理'), 12);
	assert.equal(categoryHue('历史/通史'), 38);
	assert.equal(categoryHue('计算机/系统'), 212);
	// 前后空格不影响
	assert.equal(categoryHue('  文学 / 科幻  '), 12);
});

test('微信读书实测一级分类全部有色相，且同分类跨分隔符一致', () => {
	// 实测 102 本书架条目的 14 个一级分类（category 用 - 分隔，非 /）
	const REAL = [
		'经济理财-商业', '经济理财-管理', '经济理财-财经', '经济理财-理财',
		'历史-世界史', '历史-中国古代', '历史-历史小说', '历史-历史读物',
		'个人成长-人在职场', '个人成长-人生哲学', '个人成长-励志成长', '个人成长-沟通表达', '个人成长-认知思维',
		'心理-心理学应用', '心理-心理学研究', '心理-社会心理学', '心理-认知与行为',
		'精品小说-武侠小说', '精品小说-社会小说', '精品小说-科幻小说',
		'漫画-科普漫画', '社会文化-法律', '社会文化-社科',
		'计算机-理论知识', '计算机-计算机综合',
		'政治军事-军事', '男生小说-仙侠武侠', '文学-外国文学',
		'人物传记-娱乐明星', '教育学习-考试', '哲学宗教-思维科学',
	];
	for (const cat of REAL) {
		const hue = categoryHue(cat);
		assert.notEqual(hue, null, `${cat} 落灰阶了 —— 实测分类必须有色相`);
		assert.ok(hue >= 0 && hue <= 360, `${cat} 色相越界: ${hue}`);
	}
	// 同一级分类下所有二级分类必须同色，否则书架上「同组」会散成多色
	const byTop = new Map();
	for (const cat of REAL) {
		const top = cat.split('-')[0];
		const hue = categoryHue(cat);
		if (byTop.has(top)) assert.equal(hue, byTop.get(top), `${cat} 与同分类不同色`);
		else byTop.set(top, hue);
	}
	assert.equal(byTop.size, 14, '实测一级分类应为 14 个');
});

test('名称自带的连字符不被当成分类分隔符', () => {
	// 微信读书分类体系是纯中文的，ASCII 连字符只可能属于名称本身
	assert.equal(categoryHue('Self-Help'), null);
	assert.equal(categoryHue('Sci-Fi'), null);
	assert.equal(categoryHue('GPT-4'), null);
});

test('未知分类返回 null，不猜色相', () => {
	assert.equal(categoryHue('量子玄学'), null);
	assert.equal(categoryHue(''), null);
	assert.equal(categoryHue(undefined), null);
	assert.equal(categoryHue('   '), null);
});

test('有分类的书脊带饱和度，无分类落灰阶', () => {
	const withCat = spineTone('文学/科幻', '3300045871');
	assert.equal(withCat.fromCategory, true);
	assert.equal(withCat.saturation, 34);
	assert.equal(withCat.hue, 12);

	const noCat = spineTone(undefined, '3300045871');
	assert.equal(noCat.fromCategory, false);
	// 饱和度 6% 视觉上就是中性灰，不抢占色相
	assert.equal(noCat.saturation, 6);
});

test('无分类的书之间色相可以不同，但饱和度都压到灰阶', () => {
	const a = spineTone(undefined, 'book-a');
	const b = spineTone(undefined, 'book-b');
	assert.equal(a.saturation, b.saturation);
	assert.equal(a.saturation, 6);
});

/* ───────────── 书高 ───────────── */

test('书高落在四档之内', () => {
	for (let i = 0; i < 200; i++) {
		const h = spineHeight(`book-${i}`);
		assert.ok(
			SPINE_HEIGHTS.includes(h),
			`书高 ${h} 不在四档 ${SPINE_HEIGHTS.join('/')} 内`,
		);
	}
});

test('书高跨设备一致 —— 同 bookId 恒得同结果', () => {
	for (let i = 0; i < 50; i++) {
		const id = `stable-${i}`;
		assert.equal(spineHeight(id), spineHeight(id));
	}
});

test('悬停展开高度不低于最高档，否则封面会被裁', () => {
	const tallest = Math.max(...SPINE_HEIGHTS);
	assert.ok(
		SPINE_EXPANDED_HEIGHT >= tallest,
		`展开高度 ${SPINE_EXPANDED_HEIGHT} 低于最高档 ${tallest}`,
	);
});

test('书高确实参差，不是一刀切', () => {
	const heights = new Set();
	for (let i = 0; i < 100; i++) heights.add(spineHeight(`v-${i}`));
	assert.ok(heights.size > 1, '100 本书应出现多种高度');
});

/* ───────────── 书名长度分档 ───────────── */

test('短书名不分档', () => {
	assert.equal(spineTitleClass('三体'), '');
	assert.equal(spineTitleClass('万历十五年'), '');
	assert.equal(spineTitleClass('九个字的书名啊'), '');
});

test('长书名分档压缩字号', () => {
	assert.equal(spineTitleClass('置身事内：中国政府与经'), 'is-long');
	assert.equal(spineTitleClass('置身事内：中国政府与经济发展'), 'is-xlong');
	// 演示数据里最长的一本：13 字（不含冒号外的空格）
	assert.equal(spineTitleClass('一个无封面的短篇集啊'), 'is-long');
});

test('按字符数而非 UTF-16 code unit 分档 —— emoji 不误判', () => {
	// 10 个 emoji：Array.from 得 10 字符，String.length 得 20 code unit。
	// 按 code unit 算会误判为 is-xlong（20 > 13），按字符数算才是 is-long。
	assert.equal(spineTitleClass('📚📖🔥✨🎯🎨🎭🎪🎫🎬'), 'is-long');

	// 4 个 emoji：8 个 code unit，两种算法都在不压缩档
	assert.equal(spineTitleClass('📚📖🔥✨'), '');

	// 13 个 emoji：13 字符 / 26 code unit，仍是 is-long 而非 xlong
	assert.equal(spineTitleClass('📚📖🔥✨🎯🎨🎭🎪🎫🎬🎮🎰🎲'), 'is-long');
});

test('分档边界：9 字不压缩，10 字压缩，13 字仍压缩，14 字压到底', () => {
	assert.equal(spineTitleClass('一二三四五六七八九'), ''); // 9
	assert.equal(spineTitleClass('一二三四五六七八九十'), 'is-long'); // 10
	assert.equal(spineTitleClass('一二三四五六七八九十甲乙丙'), 'is-long'); // 13
	assert.equal(spineTitleClass('一二三四五六七八九十甲乙丙丁'), 'is-xlong'); // 14
});

/* ───────────── 密度档位 ───────────── */

test('封面墙密度与书脊宽度档位互相独立', () => {
	// 两套档位数量不同，说明不能共用一套值
	assert.equal(Object.keys(WALL_WIDTH).length, 3);
	assert.equal(Object.keys(SPINE_WIDTH).length, 3);
	assert.deepEqual(Object.values(WALL_WIDTH), [180, 140, 100]);
	assert.deepEqual(Object.values(SPINE_WIDTH), [28, 34, 42]);
});

test('归一化：合法值原样保留', () => {
	assert.equal(normalizeViewMode('wall'), 'wall');
	assert.equal(normalizeViewMode('spine'), 'spine');
	assert.equal(normalizeViewMode('list'), 'list');
	assert.equal(normalizeWallDensity('large'), 'large');
	assert.equal(normalizeWallDensity('small'), 'small');
	assert.equal(normalizeSpineWidth('narrow'), 'narrow');
	assert.equal(normalizeSpineWidth('wide'), 'wide');
});

test('归一化：脏值落回默认，不穿透到视图层', () => {
	const dirty = [undefined, null, '', 'grid', 0, {}, [], true, 'WALL'];
	for (const v of dirty) {
		assert.equal(normalizeViewMode(v), 'wall', `视图模式脏值：${String(v)}`);
		assert.equal(normalizeWallDensity(v), 'medium', `密度脏值：${String(v)}`);
		assert.equal(normalizeSpineWidth(v), 'standard', `书脊宽度脏值：${String(v)}`);
	}
});

/* ───────────── 分组 ───────────── */

test('按状态分组，空组不产出', () => {
	const cards = [
		{ bookId: 'a', status: 'reading' },
		{ bookId: 'b', status: 'reading' },
		{ bookId: 'c', status: 'finished' },
	];
	const groups = groupByStatus(cards);
	assert.equal(groups.length, 2, '未读组为空不应产出');
	assert.equal(groups[0].key, 'reading');
	assert.equal(groups[0].label, '在读');
	assert.equal(groups[0].cards.length, 2);
	assert.equal(groups[1].key, 'finished');
});

test('分组顺序固定：在读 → 读完 → 未读', () => {
	const cards = [
		{ bookId: 'u', status: 'unread' },
		{ bookId: 'f', status: 'finished' },
		{ bookId: 'r', status: 'reading' },
	];
	const groups = groupByStatus(cards);
	assert.deepEqual(
		groups.map((g) => g.key),
		['reading', 'finished', 'unread'],
	);
});

test('分组不改变组内顺序 —— 排序已在筛选层完成', () => {
	const cards = [
		{ bookId: 'z', status: 'reading' },
		{ bookId: 'a', status: 'reading' },
		{ bookId: 'm', status: 'reading' },
	];
	const groups = groupByStatus(cards);
	assert.deepEqual(
		groups[0].cards.map((c) => c.bookId),
		['z', 'a', 'm'],
		'分组只做归类，不重排',
	);
});

test('空输入产出空数组', () => {
	assert.deepEqual(groupByStatus([]), []);
});

test('分组是纯函数，不改入参', () => {
	const cards = [
		{ bookId: 'a', status: 'reading' },
		{ bookId: 'b', status: 'unread' },
	];
	const snapshot = JSON.stringify(cards);
	groupByStatus(cards);
	assert.equal(JSON.stringify(cards), snapshot);
});
