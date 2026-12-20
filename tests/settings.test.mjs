/**
 * 设置归一化的测试。
 *
 * 核心不变式：
 * 1. 旧版 data.json 能干净读入 —— 旧字段 useDemoData 必须显式迁移，
 *    否则用户升级后「我明明关了演示数据」却还在用演示数据。
 * 2. 脏枚举落回默认，不穿透到视图层。
 * 3. 缺字段不影响其他字段。
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_SETTINGS, normalizeSettings } from './.build/settings.mjs';

test('空输入得到默认设置', () => {
	for (const v of [undefined, null, {}, 42, 'str', []]) {
		assert.deepEqual(normalizeSettings(v), DEFAULT_SETTINGS);
	}
});

test('默认值：数据来源是演示数据', () => {
	assert.equal(DEFAULT_SETTINGS.dataSource, 'demo');
	assert.equal(DEFAULT_SETTINGS.exportFilePath, '微信读书/weread-export.json');
});

test('合法 dataSource 原样保留', () => {
	for (const kind of ['demo', 'file', 'none']) {
		assert.equal(normalizeSettings({ dataSource: kind }).dataSource, kind);
	}
});

test('脏 dataSource 落回默认，不穿透', () => {
	for (const bad of ['gateway', 'DEMO', 1, null, {}, true]) {
		assert.equal(
			normalizeSettings({ dataSource: bad }).dataSource,
			'demo',
			`${JSON.stringify(bad)} 应落回默认`,
		);
	}
});

test('旧版 useDemoData 迁移：false → file，true → demo', () => {
	// 旧用户关掉了演示数据，说明想要真实数据 —— 不能让他升级后还在用演示数据
	assert.equal(normalizeSettings({ useDemoData: false }).dataSource, 'file');
	assert.equal(normalizeSettings({ useDemoData: true }).dataSource, 'demo');
	// 没有 useDemoData 的旧数据落到默认
	assert.equal(normalizeSettings({ booksFolder: '读书' }).dataSource, 'demo');
});

test('新字段 dataSource 优先于旧字段 useDemoData', () => {
	// 两者都在时以新字段为准 —— 用户可能手动改过 data.json
	assert.equal(normalizeSettings({ dataSource: 'none', useDemoData: false }).dataSource, 'none');
	assert.equal(normalizeSettings({ dataSource: 'demo', useDemoData: false }).dataSource, 'demo');
});

test('useDemoData 只在布尔 false 时才迁移', () => {
	// 非布尔值不是旧版的合法形态，不迁移
	for (const v of [0, '', null, 'false', 1]) {
		assert.equal(normalizeSettings({ useDemoData: v }).dataSource, 'demo');
	}
});

test('exportFilePath 空或非字符串落回默认', () => {
	for (const bad of ['', '   ', null, 42, {}, []]) {
		assert.equal(
			normalizeSettings({ exportFilePath: bad }).exportFilePath,
			DEFAULT_SETTINGS.exportFilePath,
		);
	}
	// 前后空格被裁掉
	assert.equal(normalizeSettings({ exportFilePath: '  a/b.json  ' }).exportFilePath, 'a/b.json');
});

test('视图档位脏值落回默认', () => {
	const s = normalizeSettings({ shelfView: 'grid', wallDensity: 999, spineWidth: null });
	assert.equal(s.shelfView, DEFAULT_SETTINGS.shelfView);
	assert.equal(s.wallDensity, DEFAULT_SETTINGS.wallDensity);
	assert.equal(s.spineWidth, DEFAULT_SETTINGS.spineWidth);
});

test('未提供的字段不影响其他字段', () => {
	const s = normalizeSettings({ booksFolder: '我的读书', dataSource: 'file' });
	assert.equal(s.booksFolder, '我的读书');
	assert.equal(s.dataSource, 'file');
	assert.equal(s.cardsFolder, DEFAULT_SETTINGS.cardsFolder);
	assert.equal(s.theme, DEFAULT_SETTINGS.theme);
});

test('旧版 apiKeySecretId 不会导致解析失败', () => {
	// 插件已不需要密钥，但旧 data.json 里还有这个字段
	const s = normalizeSettings({ apiKeySecretId: 'weread-traces-api-key', useDemoData: false });
	assert.equal(s.dataSource, 'file');
	assert.equal(s.booksFolder, DEFAULT_SETTINGS.booksFolder);
});

test('归一化不会把 undefined 字段写进结果', () => {
	// 展开 src 时 src 里显式的 undefined 会覆盖默认值 —— 这是个真实陷阱
	const s = normalizeSettings({ booksFolder: undefined, dataSource: undefined });
	assert.equal(s.booksFolder, DEFAULT_SETTINGS.booksFolder, '显式 undefined 不应覆盖默认值');
	assert.equal(s.dataSource, DEFAULT_SETTINGS.dataSource);
});

test('theme / density 脏值落回默认 —— 渲染层靠枚举分支，脏值会静默走错分支', () => {
	const s = normalizeSettings({ theme: 'dark', density: 'cozy' });
	assert.equal(s.theme, DEFAULT_SETTINGS.theme);
	assert.equal(s.density, DEFAULT_SETTINGS.density);
	// 合法值原样保留
	assert.equal(normalizeSettings({ theme: 'academic' }).theme, 'academic');
	assert.equal(normalizeSettings({ density: 'compact' }).density, 'compact');
	// 非字符串也落回默认
	assert.equal(normalizeSettings({ theme: 1 }).theme, DEFAULT_SETTINGS.theme);
	assert.equal(normalizeSettings({ density: null }).density, DEFAULT_SETTINGS.density);
});

test('布尔字段脏值落回默认', () => {
	const s = normalizeSettings({
		stripImagePlaceholders: 'yes',
		includeExtendedMeta: 1,
		createUserNotes: null,
	});
	assert.equal(s.stripImagePlaceholders, DEFAULT_SETTINGS.stripImagePlaceholders);
	assert.equal(s.includeExtendedMeta, DEFAULT_SETTINGS.includeExtendedMeta);
	assert.equal(s.createUserNotes, DEFAULT_SETTINGS.createUserNotes);
	// 合法布尔原样保留
	assert.equal(normalizeSettings({ createUserNotes: false }).createUserNotes, false);
});

test('路径字段脏值落回默认，不让 undefined 传下去', () => {
	const s = normalizeSettings({
		booksFolder: null,
		baseFilePath: '',
		cardsFolder: '   ',
	});
	assert.equal(s.booksFolder, DEFAULT_SETTINGS.booksFolder);
	assert.equal(s.baseFilePath, DEFAULT_SETTINGS.baseFilePath);
	assert.equal(s.cardsFolder, DEFAULT_SETTINGS.cardsFolder);
});

test('归一化结果不含任何 undefined 或 null 字段', () => {
	// 无论输入多脏，输出必须是完整可用的设置对象
	const dirty = {
		booksFolder: undefined,
		baseFilePath: null,
		cardsFolder: 42,
		theme: {},
		density: [],
		shelfView: 'x',
		wallDensity: null,
		spineWidth: 0,
		stripImagePlaceholders: 'true',
		includeExtendedMeta: undefined,
		createUserNotes: 'no',
		dataSource: 'gateway',
		exportFilePath: null,
	};
	const s = normalizeSettings(dirty);
	for (const [k, v] of Object.entries(s)) {
		assert.notEqual(v, undefined, `${k} 是 undefined`);
		assert.notEqual(v, null, `${k} 是 null`);
	}
	assert.deepEqual(s, DEFAULT_SETTINGS);
});
