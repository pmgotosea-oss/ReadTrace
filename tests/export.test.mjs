/**
 * 数据文件校验与 FileDataSource 的测试。
 *
 * 核心不变式：
 * 1. 局部脏数据只跳过该条，绝不让整份导出作废 —— 一条脏划线不能挡住 100 本书。
 * 2. 绝不编造 bookmarkId / reviewId —— block ID 是跨版本承诺，假 ID 让引用静默失效。
 * 3. 有笔记但不在书架上的书必须进 shelf() —— 实测 25 本里有 6 本属于这种情况。
 * 4. 格式版本不兼容必须硬失败 —— 勉强解析只会产出垃圾笔记。
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
	EXPORT_SCHEMA_VERSION,
	validateExportFile,
	ExportValidationError,
} from './.build/exportSchema.mjs';
import { FileDataSource } from './.build/fileSource.mjs';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));

/* ───────────── 夹具 ───────────── */

const item = (bookId, over = {}) => ({
	bookId,
	kind: 'ebook',
	title: `书 ${bookId}`,
	author: '作者',
	finished: false,
	secret: false,
	top: false,
	...over,
});

const highlight = (bookId, n, over = {}) => ({
	bookmarkId: `${bookId}_1_${n}`,
	bookId,
	chapterUid: 1,
	markText: `划线 ${n}`,
	createTime: 1700000000 + n,
	range: `${n}00-${n}99`,
	...over,
});

const thought = (bookId, n, over = {}) => ({
	reviewId: `${bookId}_rv_${n}`,
	bookId,
	content: `想法 ${n}`,
	abstract: `划线 ${n}`,
	range: `${n}00-${n}99`,
	chapterUid: 1,
	createTime: 1700000000 + n,
	...over,
});

/** 一份合法的小导出：书架 2 本 + 1 本不在书架上但有笔记 */
function goodFile(over = {}) {
	return {
		schemaVersion: EXPORT_SCHEMA_VERSION,
		exportedAt: '2026-12-16T00:00:00.000Z',
		generator: 'weread-fetch/1.0.0',
		shelf: {
			books: [item('100'), item('200')],
			albums: [],
			articleCollection: null,
		},
		books: [
			{
				bookId: '100',
				item: item('100'),
				notebook: { bookId: '100', noteCount: 2, reviewCount: 1, bookmarkCount: 0, sort: 900 },
				progress: { bookId: '100', progress: 45, readTime: 3600, updateTime: 1700000000 },
				chapters: [{ chapterUid: 1, chapterIdx: 1, title: '第一章', level: 1 }],
				highlights: [highlight('100', 1), highlight('100', 2)],
				thoughts: [thought('100', 1)],
			},
			{
				// 不在书架上，但有笔记 —— 实测 25 本里有 6 本是这样
				bookId: '999',
				item: item('999', { title: '移出书架的书' }),
				notebook: { bookId: '999', noteCount: 1, reviewCount: 0, bookmarkCount: 0, sort: 800 },
				chapters: [],
				highlights: [highlight('999', 1)],
				thoughts: [],
			},
		],
		...over,
	};
}

/** 测试用 vault 替身 */
function fakeVault(files) {
	return {
		getFileByPath(path) {
			return path in files ? { path } : null;
		},
		async read(file) {
			const content = files[file.path];
			if (content === undefined) throw new Error('no such file');
			return content;
		},
	};
}

function sourceOf(obj, path = 'data.json') {
	return new FileDataSource(fakeVault({ [path]: JSON.stringify(obj) }), path);
}

/* ───────────── 顶层结构：硬失败 ───────────── */

test('顶层不是对象 → 硬失败', () => {
	for (const bad of [null, undefined, 42, 'str', [], true]) {
		assert.throws(() => validateExportFile(bad), ExportValidationError);
	}
});

test('schemaVersion 缺失 → 硬失败，并说明它是格式版本', () => {
	assert.throws(
		() => validateExportFile({ shelf: { books: [], albums: [] }, books: [] }),
		(err) => err.path === '$.schemaVersion' && /格式版本/.test(err.message),
	);
});

test('schemaVersion 高于插件支持版本 → 硬失败，提示升级', () => {
	assert.throws(
		() => validateExportFile(goodFile({ schemaVersion: EXPORT_SCHEMA_VERSION + 1 })),
		(err) => /请升级插件/.test(err.message),
	);
});

test('schemaVersion 低于 1 → 硬失败', () => {
	assert.throws(() => validateExportFile(goodFile({ schemaVersion: 0 })), ExportValidationError);
});

test('shelf / books 类型错 → 硬失败', () => {
	assert.throws(() => validateExportFile(goodFile({ shelf: [] })), ExportValidationError);
	assert.throws(() => validateExportFile(goodFile({ shelf: null })), ExportValidationError);
	assert.throws(() => validateExportFile(goodFile({ shelf: 'x' })), ExportValidationError);
	assert.throws(() => validateExportFile(goodFile({ books: {} })), ExportValidationError);
	assert.throws(() => validateExportFile(goodFile({ books: 'x' })), ExportValidationError);
	// shelf.books / shelf.albums 缺失是允许的（空书架），只有类型错才失败
	assert.doesNotThrow(() => validateExportFile(goodFile({ shelf: {} })));
});

/* ───────────── 局部脏数据：跳过 + 警告 ───────────── */

test('合法文件零警告通过', () => {
	const { file, warnings } = validateExportFile(goodFile());
	assert.deepEqual(warnings, []);
	assert.equal(file.books.length, 2);
	assert.equal(file.shelf.books.length, 2);
});

test('缺 bookmarkId 的划线被跳过并警告，其余划线保留', () => {
	const f = goodFile();
	f.books[0].highlights = [
		highlight('100', 1),
		{ ...highlight('100', 2), bookmarkId: undefined },
		{ ...highlight('100', 3), bookmarkId: '' },
		highlight('100', 4),
	];
	const { file, warnings } = validateExportFile(f);
	assert.equal(file.books[0].highlights.length, 2, '只应保留 2 条合法划线');
	assert.deepEqual(
		file.books[0].highlights.map((h) => h.markText),
		['划线 1', '划线 4'],
	);
	assert.equal(warnings.length, 2);
	assert.ok(warnings.every((w) => /bookmarkId/.test(w)));
});

test('缺 bookmarkId 绝不编造假 ID', () => {
	const f = goodFile();
	f.books[0].highlights = [{ ...highlight('100', 1), bookmarkId: null }];
	const { file } = validateExportFile(f);
	assert.equal(file.books[0].highlights.length, 0, '不能生成任何替代 ID');
});

test('缺 reviewId 的想法被跳过，其余保留', () => {
	const f = goodFile();
	f.books[0].thoughts = [thought('100', 1), { ...thought('100', 2), reviewId: 123 }];
	const { file, warnings } = validateExportFile(f);
	assert.equal(file.books[0].thoughts.length, 1);
	assert.ok(warnings.some((w) => /reviewId/.test(w)));
});

test('一条脏划线不影响另外的书', () => {
	const f = goodFile();
	f.books[0].highlights = [{ ...highlight('100', 1), bookmarkId: undefined }];
	const { file } = validateExportFile(f);
	// 999 那本必须完好
	assert.equal(file.books[1].highlights.length, 1);
	assert.equal(file.books.length, 2, '两本书都应在');
});

test('bookId 缺失的书被跳过，其余书保留', () => {
	const f = goodFile();
	f.books.push({ bookId: '', item: item(''), chapters: [], highlights: [], thoughts: [] });
	f.books.push({ item: item('x'), chapters: [], highlights: [], thoughts: [] });
	const { file, warnings } = validateExportFile(f);
	assert.equal(file.books.length, 2, '只保留原本合法的 2 本');
	assert.equal(warnings.filter((w) => /bookId/.test(w)).length, 2);
});

test('item 缺失的书被跳过 —— 不编造书名', () => {
	const f = goodFile();
	f.books.push({ bookId: '777', chapters: [], highlights: [], thoughts: [] });
	const { file, warnings } = validateExportFile(f);
	assert.equal(file.books.length, 2);
	assert.ok(warnings.some((w) => /item/.test(w)));
});

test('item.bookId 与 bookId 不一致 → 跳过该书', () => {
	const f = goodFile();
	f.books.push({ bookId: '777', item: item('888'), chapters: [], highlights: [], thoughts: [] });
	const { file, warnings } = validateExportFile(f);
	assert.equal(file.books.length, 2);
	assert.ok(warnings.some((w) => /不一致/.test(w)));
});

test('重复 bookId 只保留第一条并警告', () => {
	const f = goodFile();
	f.books.push({
		bookId: '100',
		item: item('100', { title: '重复的第二条' }),
		chapters: [],
		highlights: [],
		thoughts: [],
	});
	const { file, warnings } = validateExportFile(f);
	assert.equal(file.books.length, 2);
	assert.equal(file.books[0].item.title, '书 100', '应保留先到的');
	assert.ok(warnings.some((w) => /重复/.test(w)));
});

test('可选字段类型错只丢该字段，不丢整条', () => {
	const f = goodFile();
	// 只留一条划线，脏掉它的可选字段
	f.books[0].highlights = [
		{
			...highlight('100', 1),
			range: 123,
			colorStyle: 'red',
			bookId: null,
		},
	];
	const { file, warnings } = validateExportFile(f);
	const h = file.books[0].highlights[0];
	assert.equal(file.books[0].highlights.length, 1, '划线本身要保留');
	assert.equal(h.range, undefined);
	assert.equal(h.colorStyle, undefined);
	assert.equal(h.bookId, '100', 'bookId 应回退到所属书的 ID');
	assert.equal(h.markText, '划线 1', '其他字段不受影响');
	assert.ok(warnings.length >= 2);
});

test('bookmarkId 与 reviewId 必须原样透传，一个字符都不能改', () => {
	const f = goodFile();
	// 网关真实形态：含下划线、连字符、chapterUid 与 range
	f.books[0].highlights[0].bookmarkId = 'fictional-book_1_100-200';
	f.books[0].thoughts[0].reviewId = 'example-user_review-001';
	const { file } = validateExportFile(f);
	assert.equal(file.books[0].highlights[0].bookmarkId, 'fictional-book_1_100-200');
	assert.equal(file.books[0].thoughts[0].reviewId, 'example-user_review-001');
});

test('非法 kind 的想法按 thought 处理并警告', () => {
	const f = goodFile();
	f.books[0].thoughts[0].kind = 'bookmark';
	const { file, warnings } = validateExportFile(f);
	assert.equal(file.books[0].thoughts.length, 1, '想法要保留');
	assert.equal(file.books[0].thoughts[0].kind, undefined);
	assert.ok(warnings.some((w) => /kind/.test(w)));
});

test('三种合法 kind 原样通过', () => {
	// rating 必须带 star —— 缺了会在渲染层被静默丢弃，校验层要告警（见下一条测试）
	const withStar = { thought: {}, note: {}, rating: { star: 100 } };
	for (const kind of ['thought', 'note', 'rating']) {
		const f = goodFile();
		f.books[0].thoughts[0].kind = kind;
		Object.assign(f.books[0].thoughts[0], withStar[kind]);
		const { file, warnings } = validateExportFile(f);
		assert.equal(file.books[0].thoughts[0].kind, kind);
		assert.deepEqual(warnings, [], `${kind} 不该有警告`);
	}
});

test('rating 缺 star → 警告但保留数据', () => {
	// 渲染层 star == null 会直接跳过这条，校验警告是用户唯一的线索
	const f = goodFile();
	f.books[0].thoughts[0] = { reviewId: 'r1', createTime: 1, content: '', kind: 'rating' };
	const { file, warnings } = validateExportFile(f);
	assert.equal(file.books[0].thoughts.length, 1, '数据要留着');
	assert.ok(warnings.some((w) => /rating.*缺 star/.test(w)), `缺警告：${warnings.join('；')}`);
});

test('内容为空却带 star 却没标 kind → 警告', () => {
	// 这是 rating 漏标 kind 的形态，会被渲染层当 thought 丢掉
	const f = goodFile();
	f.books[0].thoughts[0] = { reviewId: 'r1', createTime: 1, content: '', star: 100 };
	const { file, warnings } = validateExportFile(f);
	assert.equal(file.books[0].thoughts.length, 1);
	assert.ok(warnings.some((w) => /看起来是评分/.test(w)), `缺警告：${warnings.join('；')}`);
});

test('正常的空内容想法不误报', () => {
	// 没有 star 的空内容是普通脏数据，不该被当成「漏标 kind 的评分」
	const f = goodFile();
	f.books[0].thoughts[0] = { reviewId: 'r1', createTime: 1, content: '' };
	const { warnings } = validateExportFile(f);
	assert.deepEqual(warnings, [], '不该误报');
});

test('非法 kind 的书架条目被跳过并警告', () => {
	const f = goodFile();
	f.shelf.books.push({ ...item('300'), kind: 'magazine' });
	const { file, warnings } = validateExportFile(f);
	assert.equal(file.shelf.books.length, 2);
	assert.ok(warnings.some((w) => /kind/.test(w)));
});

test('notebook 缺关键字段 → 忽略整个 notebook，书保留', () => {
	const f = goodFile();
	f.books[0].notebook = { bookId: '100', noteCount: 2 };
	const { file, warnings } = validateExportFile(f);
	assert.equal(file.books[0].notebook, undefined);
	assert.equal(file.books.length, 2);
	assert.ok(warnings.some((w) => /notebook/.test(w)));
});

test('progress / meta 脏了只丢自己', () => {
	const f = goodFile();
	f.books[0].progress = { bookId: '100', progress: 'half' };
	f.books[0].meta = { bookId: '100', publisher: 42, rating: NaN };
	const { file } = validateExportFile(f);
	assert.equal(file.books[0].progress, undefined);
	assert.equal(file.books[0].meta.publisher, undefined);
	assert.equal(file.books[0].meta.rating, undefined);
	assert.equal(file.books.length, 2);
});

test('文件自带的 warnings 原样带出', () => {
	const f = goodFile({ warnings: ['《原则》限流重试 3 次后仍失败', 42] });
	const { file } = validateExportFile(f);
	assert.deepEqual(file.warnings, ['《原则》限流重试 3 次后仍失败']);
});

/* ───────────── FileDataSource ───────────── */

test('shelf() 合并书架条目与不在书架上的有笔记的书', async () => {
	const src = sourceOf(goodFile());
	const items = await src.shelf();
	const ids = items.map((i) => i.bookId).sort();
	assert.deepEqual(ids, ['100', '200', '999'], '999 不在书架上但有笔记，必须出现');
});

test('shelf() 不重复：书架上已有的书不会被笔记详情重复添加', async () => {
	const src = sourceOf(goodFile());
	const items = await src.shelf();
	assert.equal(items.length, 3);
	assert.equal(new Set(items.map((i) => i.bookId)).size, 3);
});

test('shelf() 书架快照优先于笔记详情里的 item', async () => {
	const f = goodFile();
	f.shelf.books[0].title = '书架上的新标题';
	f.books[0].item.title = '笔记详情里的旧标题';
	const src = sourceOf(f);
	const items = await src.shelf();
	const one = items.find((i) => i.bookId === '100');
	assert.equal(one.title, '书架上的新标题');
});

test('shelf() 包含文章收藏入口', async () => {
	const f = goodFile();
	f.shelf.articleCollection = item('mpbook', {
		kind: 'article-collection',
		title: '文章收藏',
		secret: true,
	});
	const src = sourceOf(f);
	const items = await src.shelf();
	assert.ok(items.some((i) => i.bookId === 'mpbook' && i.kind === 'article-collection'));
});

test('book() 返回完整数据包，且不与缓存共享引用', async () => {
	const src = sourceOf(goodFile());
	const p = await src.book('100');
	assert.equal(p.item.bookId, '100');
	assert.equal(p.highlights.length, 2);
	assert.equal(p.thoughts.length, 1);
	assert.equal(p.chapters.length, 1);
	assert.equal(p.progress.progress, 45);
	// 改返回值不能污染缓存
	p.highlights[0].markText = '被改了';
	const again = await src.book('100');
	assert.equal(again.highlights[0].markText, '划线 1');
});

test('book() 对书架上有但无笔记详情的书返回空 payload', async () => {
	const src = sourceOf(goodFile());
	const p = await src.book('200');
	assert.equal(p.item.bookId, '200');
	assert.deepEqual(p.highlights, []);
	assert.deepEqual(p.thoughts, []);
	assert.equal(p.progress, undefined);
});

test('book() 对不存在的书抛 not-found', async () => {
	const src = sourceOf(goodFile());
	await assert.rejects(() => src.book('nope'), (e) => e.code === 'not-found');
});

test('bookMeta / progress 缺失时抛 not-found 而不是返回空对象', async () => {
	const src = sourceOf(goodFile());
	await assert.rejects(() => src.bookMeta('999'), (e) => e.code === 'not-found');
	await assert.rejects(() => src.progress('999'), (e) => e.code === 'not-found');
});

test('notebooks() 按 sort 降序分页', async () => {
	const f = goodFile();
	f.books.push({
		bookId: '300',
		item: item('300'),
		notebook: { bookId: '300', noteCount: 1, reviewCount: 1, bookmarkCount: 0, sort: 1000 },
		chapters: [],
		highlights: [],
		thoughts: [],
	});
	const src = sourceOf(f);
	const page = await src.notebooks();
	assert.deepEqual(page.items.map((e) => e.bookId), ['300', '100', '999']);
	assert.equal(page.cursor.hasMore, false);
});

test('notebooks() 游标翻页不重复', async () => {
	const f = goodFile();
	for (let i = 0; i < 25; i++) {
		const id = `b${i}`;
		f.books.push({
			bookId: id,
			item: item(id),
			notebook: { bookId: id, noteCount: 1, reviewCount: 1, bookmarkCount: 0, sort: 5000 - i },
			chapters: [],
			highlights: [],
			thoughts: [],
		});
	}
	const src = sourceOf(f);
	const seen = new Set();
	let cursor;
	let pages = 0;
	do {
		const page = await src.notebooks(cursor);
		for (const e of page.items) {
			assert.equal(seen.has(e.bookId), false, `${e.bookId} 重复出现`);
			seen.add(e.bookId);
		}
		cursor = page.cursor;
		pages++;
		assert.ok(pages < 10, '分页不收敛');
	} while (cursor.hasMore);
	assert.equal(seen.size, 27, '2 本原有 + 25 本新增');
});

test('每次调用都重新读盘 —— 文件更新后立即生效', async () => {
	const files = { 'data.json': JSON.stringify(goodFile()) };
	const src = new FileDataSource(fakeVault(files), 'data.json');
	assert.equal((await src.shelf()).length, 3);

	// 外部重写文件，多了一本
	const f2 = goodFile();
	f2.shelf.books.push(item('400'));
	files['data.json'] = JSON.stringify(f2);
	assert.equal((await src.shelf()).length, 4);
});

test('文件不存在 → not-found，消息里带路径', async () => {
	const src = new FileDataSource(fakeVault({}), 'missing.json');
	await assert.rejects(
		() => src.shelf(),
		(e) => e.code === 'not-found' && e.message.includes('missing.json'),
	);
});

test('不是合法 JSON → schema-changed', async () => {
	const src = new FileDataSource(fakeVault({ 'data.json': '{ 这不是 JSON' }), 'data.json');
	await assert.rejects(() => src.shelf(), (e) => e.code === 'schema-changed');
});

test('格式版本不兼容 → schema-changed，且消息带位置', async () => {
	const src = sourceOf(goodFile({ schemaVersion: 99 }));
	await assert.rejects(
		() => src.shelf(),
		(e) => e.code === 'schema-changed' && /schemaVersion/.test(e.message),
	);
});

test('未配置路径 → not-configured，不去读盘', async () => {
	const src = new FileDataSource(fakeVault({}), '');
	await assert.rejects(() => src.shelf(), (e) => e.code === 'not-configured');
	const status = await src.authStatus();
	assert.equal(status.configured, false);
});

test('authStatus 反映文件可用性与警告数', async () => {
	const ok = await sourceOf(goodFile()).authStatus();
	assert.equal(ok.configured, true);
	assert.equal(ok.valid, true);
	assert.equal(ok.account.shelfCount, 2);
	assert.equal(ok.account.notebookCount, 2);
	assert.equal(ok.reason, undefined);

	const bad = await sourceOf(goodFile({ shelf: [] })).authStatus();
	assert.equal(bad.configured, true);
	assert.equal(bad.valid, false);
	assert.ok(bad.reason);

	// 有警告时 reason 给出数量
	const f = goodFile();
	f.books[0].highlights.push({ ...highlight('100', 9), bookmarkId: undefined });
	const warned = await sourceOf(f).authStatus();
	assert.equal(warned.valid, true);
	assert.match(warned.reason, /1 条警告/);
});

test('getWarnings 汇总文件自带与校验发现的警告', async () => {
	const f = goodFile({ warnings: ['写入方记的问题'] });
	f.books[0].highlights.push({ ...highlight('100', 9), bookmarkId: undefined });
	const src = sourceOf(f);
	await src.shelf();
	const ws = src.getWarnings();
	assert.equal(ws.length, 2);
	assert.equal(ws[0], '写入方记的问题', '文件自带的排前面，更接近问题源头');
});

test('fingerprintOf 用概览自带的 readingProgress，不依赖加载状态', async () => {
	const src = sourceOf(goodFile());
	// 同步方法：调用前从未 load()，byId 是空的
	const fp = src.fingerprintOf(
		{ bookId: '100', noteCount: 2, reviewCount: 1, bookmarkCount: 0, sort: 900, readingProgress: 45 },
		item('100', { finished: true, readUpdateTime: 123 }),
	);
	assert.equal(fp.bookId, '100');
	assert.equal(fp.progress, 45, '进度必须来自 entry，不能因未加载而丢');
	assert.equal(fp.finished, true);
	assert.equal(fp.readUpdateTime, 123);

	// load() 之后结果必须一致 —— 同步方法不该受加载状态影响
	await src.shelf();
	const fp2 = src.fingerprintOf(
		{ bookId: '100', noteCount: 2, reviewCount: 1, bookmarkCount: 0, sort: 900, readingProgress: 45 },
		item('100', { finished: true, readUpdateTime: 123 }),
	);
	assert.deepEqual(fp2, fp);
});

/* ───────────── 文档示例 ───────────── */

/**
 * 「数据文件格式.md」里的最小示例必须能真的通过校验。
 *
 * 文档里的示例跑不通比没有文档更糟 —— 写入方会照着它写，然后整份文件被拒。
 * 这个测试直接从 Markdown 里提取 JSON 块，因此文档改了这里会跟着走，
 * 不会出现「文档和校验器各说各话」。
 */
function extractDocExample() {
	const md = readFileSync(join(here, '..', '数据文件格式.md'), 'utf8');
	// 取最后一个 ```json 块 —— 「最小示例」在文档末尾
	const blocks = [...md.matchAll(/```json\n([\s\S]*?)```/g)];
	assert.ok(blocks.length > 0, '文档里没有 JSON 示例块');
	return JSON.parse(blocks[blocks.length - 1][1]);
}

test('文档里的最小示例能通过校验且零警告', () => {
	const raw = extractDocExample();
	const { file, warnings } = validateExportFile(raw);
	assert.equal(warnings.length, 0, `文档示例有警告：${warnings.join('；')}`);
	assert.equal(file.schemaVersion, EXPORT_SCHEMA_VERSION);
	assert.equal(file.shelf.books.length, 1);
	assert.equal(file.books.length, 1);
	assert.equal(file.books[0].highlights.length, 1);
	assert.equal(file.books[0].thoughts.length, 1);
});

test('文档示例能被 FileDataSource 完整消费', async () => {
	const raw = extractDocExample();
	const src = sourceOf(raw);

	const shelf = await src.shelf();
	assert.equal(shelf.length, 1, '书架应 1 条');
	assert.equal(shelf[0].title, '经营的本质');

	const payload = await src.book('3300017975');
	assert.equal(payload.highlights.length, 1);
	assert.equal(payload.thoughts.length, 1);
	assert.equal(payload.progress?.progress, 32);
	assert.equal(payload.chapters.length, 1);
	// block ID 的来源必须原样到达渲染层
	assert.equal(payload.highlights[0].bookmarkId, 'example-book_13_5557-5574');
	assert.equal(payload.thoughts[0].reviewId, 'example-user_review-001');
});
