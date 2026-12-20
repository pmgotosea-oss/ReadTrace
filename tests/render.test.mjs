/**
 * 渲染层测试。
 *
 * 重点验证两件事：
 * 1. 纯函数性 —— 相同输入必须产生字节级相同的输出，这是幂等写入的前提。
 * 2. 配对正确性 —— 想法能否正确挂到划线下，配不上的不能丢。
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderBookNote, DEFAULT_RENDER_OPTIONS, TRASH_RETENTION_DAYS } from './.build/render.mjs';
import { highlightBlockId, thoughtBlockId, isPluginBlockId, extractBlockId } from './.build/blockId.mjs';
import { toBlockquote, cleanMarkText, formatDuration, safeFileName } from './.build/escape.mjs';
import { buildViewModel, sortBookshelf } from './.build/model.mjs';

/** 构造测试用书籍数据包 */
function payload(overrides = {}) {
	return {
		item: {
			bookId: '3300045871',
			kind: 'ebook',
			title: '三体',
			author: '刘慈欣',
			cover: 'https://cdn.example/cover.jpg',
			category: '文学/科幻',
			readUpdateTime: 1765708800,
			finished: false,
			secret: false,
			top: false,
			shelves: ['科幻精选'],
			readerLink: 'https://weread.qq.com/web/reader/abc',
			...overrides.item,
		},
		meta: {
			bookId: '3300045871',
			publisher: '重庆出版社',
			isbn: '9787536692930',
			rating: 87,
			...overrides.meta,
		},
		progress: {
			bookId: '3300045871',
			progress: 45,
			readTime: 12600,
			updateTime: 1765708800,
			...overrides.progress,
		},
		chapters: overrides.chapters ?? [
			{ chapterUid: 21, chapterIdx: 21, title: '三体、周文王、长夜', level: 1 },
			{ chapterUid: 34, chapterIdx: 34, title: '虫子', level: 1 },
		],
		highlights: overrides.highlights ?? [
			{
				bookmarkId: 'bm-001',
				bookId: '3300045871',
				chapterUid: 34,
				markText: '给岁月以文明，而不是给文明以岁月。',
				createTime: 1765708800,
				range: '100-200',
			},
			{
				bookmarkId: 'bm-002',
				bookId: '3300045871',
				chapterUid: 21,
				markText: '弱小和无知不是生存的障碍，傲慢才是。',
				createTime: 1765618800,
				range: '300-400',
			},
		],
		thoughts: overrides.thoughts ?? [
			{
				reviewId: 'rv-001',
				bookId: '3300045871',
				content: '这句在全书里出现了三次，前两次是伏笔。',
				abstract: '给岁月以文明，而不是给文明以岁月。',
				range: '100-200',
				chapterUid: 34,
				createTime: 1765708900,
			},
		],
		notebook: overrides.notebook ?? {
			bookId: '3300045871',
			noteCount: 2,
			reviewCount: 1,
			bookmarkCount: 3,
			sort: 1765708900,
		},
	};
}

const opts = (o = {}) => ({ ...DEFAULT_RENDER_OPTIONS, ...o });

test('纯函数性：相同输入产生字节级相同输出', () => {
	const p = payload();
	const a = renderBookNote(p, opts());
	const b = renderBookNote(p, opts());
	assert.equal(a, b);
	assert.equal(Buffer.from(a).equals(Buffer.from(b)), true);
});

test('纯函数性：多次渲染稳定，且不含当前时间', () => {
	const p = payload();
	const out = renderBookNote(p, opts());
	const year = String(new Date().getFullYear());
	// 生成层不得写入同步时间戳，否则每次同步都会改变文件
	assert.equal(out.includes(`sync_at`), false);
	// 允许出现年份（出版时间、划线时间），但不得出现今天的具体时分
	const today = new Date().toISOString().slice(0, 10);
	assert.equal(out.includes(today), false, `输出不应包含当天日期 ${today}`);
	void year;
});

test('想法正确挂到划线下', () => {
	const out = renderBookNote(payload(), opts());
	const hid = highlightBlockId('bm-001');
	const tid = thoughtBlockId('rv-001');
	const hi = out.indexOf(`^${hid}`);
	const ti = out.indexOf(`^${tid}`);
	assert.ok(hi > -1, '划线 block ID 应存在');
	assert.ok(ti > -1, '想法 block ID 应存在');
	assert.ok(ti > hi, '想法应出现在对应划线之后');
	assert.ok(out.includes('这句在全书里出现了三次'));
});

test('配不上的想法不丢弃，归入其他想法', () => {
	const p = payload({
		thoughts: [
			{
				reviewId: 'rv-orphan',
				bookId: '3300045871',
				content: '整本书读完后的总体评价。',
				createTime: 1765709000,
				star: 5,
				isFinish: true,
			},
		],
	});
	const out = renderBookNote(p, opts());
	assert.ok(out.includes('整本书读完后的总体评价'), '孤立想法必须保留');
	assert.ok(out.includes(`^${thoughtBlockId('rv-orphan')}`), '孤立想法也要有 block ID');
	assert.ok(out.includes('其他想法'), '应归入其他想法区');
});

test('章节按 chapterIdx 升序，不是按输入顺序', () => {
	const out = renderBookNote(payload(), opts());
	const i21 = out.indexOf('第 21 章');
	const i34 = out.indexOf('第 34 章');
	assert.ok(i21 > -1 && i34 > -1);
	assert.ok(i21 < i34, '第 21 章应排在第 34 章之前');
});

test('章节内划线按创建时间升序', () => {
	const p = payload({
		highlights: [
			{ bookmarkId: 'b-late', bookId: 'x', chapterUid: 21, markText: '较晚的划线', createTime: 2000, range: '1-2' },
			{ bookmarkId: 'b-early', bookId: 'x', chapterUid: 21, markText: '较早的划线', createTime: 1000, range: '3-4' },
		],
		thoughts: [],
	});
	const out = renderBookNote(p, opts());
	assert.ok(out.indexOf('较早的划线') < out.indexOf('较晚的划线'));
});

test('block ID 稳定且合法', () => {
	const id = highlightBlockId('bm-001');
	assert.match(id, /^wr-h-[0-9a-f]{8}$/);
	assert.equal(highlightBlockId('bm-001'), id, '同输入必须同输出');
	assert.notEqual(highlightBlockId('bm-001'), highlightBlockId('bm-002'));
	assert.ok(isPluginBlockId(id));
	assert.equal(isPluginBlockId('some-other-id'), false);
	assert.equal(thoughtBlockId('rv-001').startsWith('wr-t-'), true);
});

test('block ID 对含非法字符的原始 ID 仍输出合法格式', () => {
	for (const raw of ['abc def', '中文ID', 'a/b\\c', '', '   ', '#hash^caret']) {
		const id = highlightBlockId(raw);
		if (raw.trim() === '') {
			assert.equal(id, '', '空 ID 应返回空字符串');
		} else {
			assert.match(id, /^wr-h-[0-9a-f]{8}$/, `原始 ID ${JSON.stringify(raw)} 应生成合法 block ID`);
		}
	}
});

test('block ID 可从渲染结果中提取', () => {
	const out = renderBookNote(payload(), opts());
	const lines = out.split('\n').filter((l) => l.includes('^wr-'));
	assert.ok(lines.length >= 3, '至少应有 2 条划线 + 1 条想法的 block ID 行');
	for (const line of lines) {
		const id = extractBlockId(line);
		assert.ok(id, `应能从行中提取 block ID: ${line}`);
		assert.ok(isPluginBlockId(id));
	}
});

test('划线原文中的 Markdown 特殊字符被正确转义', () => {
	const p = payload({
		highlights: [
			{
				bookmarkId: 'bm-md',
				bookId: 'x',
				chapterUid: 21,
				markText: '# 标题\n- 列表\n1. 编号\n[[双链]] *强调* `code` > 引用 | 表格',
				createTime: 1000,
				range: '1-9',
			},
		],
		thoughts: [],
	});
	const out = renderBookNote(p, opts());
	assert.ok(out.includes('\\# 标题'), '行首井号应转义');
	assert.ok(out.includes('\\- 列表'), '行首减号应转义');
	assert.ok(out.includes('1\\. 编号'), '行首有序列表应转义');
	assert.ok(out.includes('\\[\\[双链\\]\\]'), '双链语法应转义');
	assert.ok(out.includes('\\*强调\\*'), '强调应转义');
	assert.ok(out.includes('\\`code\\`'), '反引号应转义');
	assert.ok(out.includes('\\| 表格'), '竖线应转义');
});

test('正文中的连字符与句点不转义，保持源码可读', () => {
	const out = toBlockquote('给岁月以文明 - 而不是给文明以岁月。第 3 章。');
	assert.equal(out, '> 给岁月以文明 - 而不是给文明以岁月。第 3 章。');
});

test('多行划线保留空行为引用块内的空行', () => {
	const out = toBlockquote('第一行\n\n第三行');
	assert.equal(out, '> 第一行\n>\n> 第三行');
});

test('零宽字符被清理', () => {
	assert.equal(cleanMarkText('给岁月\u200d以文明'), '给岁月以文明');
	assert.equal(cleanMarkText('a\u200bb\ufeffc'), 'abc');
});

test('图片占位符可配置过滤', () => {
	assert.equal(cleanMarkText('前[图片]后', true), '前后');
	assert.equal(cleanMarkText('前[图片]后', false), '前[图片]后');
});

test('空划线被跳过，不产生空引用块', () => {
	const p = payload({
		highlights: [
			{ bookmarkId: 'bm-empty', bookId: 'x', chapterUid: 21, markText: '   ', createTime: 1000, range: '1-2' },
			{ bookmarkId: 'bm-ok', bookId: 'x', chapterUid: 21, markText: '正常划线', createTime: 1001, range: '3-4' },
		],
		thoughts: [],
	});
	const out = renderBookNote(p, opts());
	assert.ok(out.includes('正常划线'));
	assert.equal(out.includes(`^${highlightBlockId('bm-empty')}`), false, '空划线不应生成 block ID');
});

test('无划线无想法时输出占位说明', () => {
	const p = payload({ highlights: [], thoughts: [] });
	const out = renderBookNote(p, opts());
	assert.ok(out.includes('这本书还没有划线与想法'));
});

test('三套模板都能渲染且互不相同', () => {
	const p = payload();
	const minimal = renderBookNote(p, opts({ theme: 'minimal' }));
	const card = renderBookNote(p, opts({ theme: 'card' }));
	const academic = renderBookNote(p, opts({ theme: 'academic' }));
	assert.notEqual(minimal, card);
	assert.notEqual(card, academic);
	assert.ok(card.includes('> [!quote]'), 'card 主题应有 quote callout');
	assert.equal(minimal.includes('> [!quote]'), false, 'minimal 主题不应有 quote callout');
	assert.ok(minimal.includes('> [!info]') === false, 'minimal 主题头部不用 callout');
});

test('扩展元数据默认不写入，开启后写入', () => {
	const p = payload();
	const off = renderBookNote(p, opts({ includeExtendedMeta: false }));
	const on = renderBookNote(p, opts({ includeExtendedMeta: true }));
	assert.equal(off.includes('isbn'), false);
	assert.equal(off.includes('publisher'), false);
	assert.ok(on.includes('isbn: "9787536692930"'));
	assert.ok(on.includes('publisher: "重庆出版社"'));
});

test('frontmatter 含稳定标识与跳转链接', () => {
	const out = renderBookNote(payload(), opts());
	assert.ok(out.startsWith('---\n'));
	assert.ok(out.includes('type: weread-book'));
	assert.ok(out.includes('weread_id: "3300045871"'));
	assert.ok(out.includes('status: "在读"'));
	assert.ok(out.includes('progress: 45'));
	assert.ok(out.includes('reader_link: "https://weread.qq.com/web/reader/abc"'));
	assert.ok(out.includes('shelves: ["科幻精选"]'));
});

test('frontmatter 不自行拼接 weread 链接', () => {
	const p = payload({
		item: { readerLink: undefined, deepLink: undefined },
	});
	const out = renderBookNote(p, opts());
	assert.equal(out.includes('reader_link'), false);
	assert.equal(out.includes('deep_link'), false);
	assert.equal(out.includes('weread://'), false, '不得出现自行拼接的 weread:// 链接');
});

test('阅读状态判定：progress 决定在读/未读', () => {
	const reading = renderBookNote(payload(), opts());
	assert.ok(reading.includes('status: "在读"'));

	const unread = renderBookNote(payload({ progress: { bookId: 'x', progress: 0 } }), opts());
	assert.ok(unread.includes('status: "未读"'));

	const finished = renderBookNote(payload({ item: { finished: true } }), opts());
	assert.ok(finished.includes('status: "读完"'));
});

test('回收区渲染且标注保留天数', () => {
	const p = payload();
	const out = renderBookNote(
		p,
		opts({
			trashed: [
				{ bookmarkId: 'bm-gone', markText: '线上已删除的划线', chapterUid: 21, trashedAt: 1765700000 },
			],
		}),
	);
	assert.ok(out.includes('已从微信读书移除'));
	assert.ok(out.includes('线上已删除的划线'));
	assert.ok(out.includes(String(TRASH_RETENTION_DAYS)));
	assert.ok(out.includes(`^${highlightBlockId('bm-gone')}`));
});

test('区域标记成对出现', () => {
	const out = renderBookNote(payload(), opts());
	for (const m of ['weread:meta', 'weread:highlights']) {
		assert.equal((out.match(new RegExp(`${m}:begin`, 'g')) || []).length, 1, `${m}:begin 应出现一次`);
		assert.equal((out.match(new RegExp(`${m}:end`, 'g')) || []).length, 1, `${m}:end 应出现一次`);
	}
});

test('输出末尾恰好一个换行，无多余空行', () => {
	const out = renderBookNote(payload(), opts());
	assert.ok(out.endsWith('\n'));
	assert.equal(out.endsWith('\n\n'), false);
	assert.equal(/\n{3,}/.test(out), false, '不应出现连续三个以上换行');
});

test('关联笔记链接写入头部', () => {
	const out = renderBookNote(payload(), opts({ noteLink: '[[三体 - 读书笔记]]' }));
	assert.ok(out.includes('关联笔记：[[三体 - 读书笔记]]'));
});

test('时长格式化', () => {
	assert.equal(formatDuration(12600), '3 小时 30 分');
	assert.equal(formatDuration(3600), '1 小时');
	assert.equal(formatDuration(90), '2 分');
	assert.equal(formatDuration(0), '0 分');
	assert.equal(formatDuration(-1), '');
	assert.equal(formatDuration(NaN), '');
});

test('文件名安全化', () => {
	assert.equal(safeFileName('a/b\\c:d*e?f"g<h>i|j'), 'a b c d e f g h i j');
	assert.equal(safeFileName('   '), 'untitled');
	assert.equal(safeFileName('三体'), '三体');
	assert.ok(safeFileName('x'.repeat(200)).length <= 120);
});

test('视图模型：分组与统计', () => {
	const vm = buildViewModel([payload()]);
	assert.equal(vm.books.length, 1);
	assert.equal(vm.stats.totalBooks, 1);
	assert.equal(vm.stats.totalHighlights, 2);
	assert.equal(vm.stats.totalThoughts, 1);
	assert.equal(vm.stats.reading, 1);
});

test('视图模型：书架排序默认按最近阅读降序', () => {
	const items = [
		{ bookId: 'a', title: 'A', author: '', kind: 'ebook', finished: false, secret: false, top: false, readUpdateTime: 100 },
		{ bookId: 'b', title: 'B', author: '', kind: 'ebook', finished: false, secret: false, top: false, readUpdateTime: 300 },
		{ bookId: 'c', title: 'C', author: '', kind: 'ebook', finished: false, secret: false, top: false, readUpdateTime: 200 },
	];
	const sorted = sortBookshelf(items, 'recent');
	assert.deepEqual(sorted.map((i) => i.bookId), ['b', 'c', 'a']);
});

test('视图模型：置顶优先于排序', () => {
	const items = [
		{ bookId: 'a', title: 'A', author: '', kind: 'ebook', finished: false, secret: false, top: false, readUpdateTime: 300 },
		{ bookId: 'b', title: 'B', author: '', kind: 'ebook', finished: false, secret: false, top: true, readUpdateTime: 100 },
	];
	const sorted = sortBookshelf(items, 'recent');
	assert.equal(sorted[0].bookId, 'b', '置顶项应排最前');
});

test('视图模型：按标题排序', () => {
	const items = [
		{ bookId: 'a', title: 'C 书', author: '', kind: 'ebook', finished: false, secret: false, top: false },
		{ bookId: 'b', title: 'A 书', author: '', kind: 'ebook', finished: false, secret: false, top: false },
		{ bookId: 'c', title: 'B 书', author: '', kind: 'ebook', finished: false, secret: false, top: false },
	];
	const sorted = sortBookshelf(items, 'title');
	assert.deepEqual(sorted.map((i) => i.title), ['A 书', 'B 书', 'C 书']);
});

test('视图模型：按进度排序', () => {
	const vm = buildViewModel([
		payload({ item: { bookId: 'a', title: 'A' }, progress: { bookId: 'a', progress: 10 } }),
		payload({ item: { bookId: 'b', title: 'B' }, progress: { bookId: 'b', progress: 90 } }),
	]);
	const sorted = sortBookshelf(vm.books.map((b) => b.item), 'progress', vm.progressByBookId);
	assert.equal(sorted[0].bookId, 'b');
});

/* ───────────── 想法类型（实测 /review/list/mine 的 type=1 与 type=4） ───────────── */

test('kind 缺省按 thought 处理，老数据与演示数据行为不变', () => {
	const p = payload();
	const out = renderBookNote(p, opts());
	assert.ok(out.includes('**想法**：'), '无 kind 字段应渲染为「想法」');
	// 与显式标注 thought 的输出必须字节级一致
	const explicit = payload({
		thoughts: [{ ...p.thoughts[0], kind: 'thought' }],
	});
	assert.equal(renderBookNote(explicit, opts()), out);
});

test('note 挂到插图划线下，标签与「想法」区分', () => {
	// 实测：type=4 的 range 跨度恒为 1，会与 [插图] 划线的 range 完全相同
	const p = payload({
		highlights: [
			{
				bookmarkId: 'fictional-book_2_100-200',
				bookId: '3300045871',
				chapterUid: 21,
				markText: '[插图]',
				createTime: 1526823879,
				range: '19382-19383',
			},
		],
		thoughts: [
			{
				reviewId: 'example-user_image-note-001',
				bookId: '3300045871',
				kind: 'note',
				content: '产品决策表',
				abstract: '',
				range: '19382-19383',
				chapterUid: 21,
				chapterName: '第3章 产品设计：核心是用户需求驱动',
				createTime: 1526823879,
			},
		],
	});
	const out = renderBookNote(p, opts());
	const hid = highlightBlockId('fictional-book_2_100-200');
	const tid = thoughtBlockId('example-user_image-note-001');
	const hi = out.indexOf(`^${hid}`);
	const ti = out.indexOf(`^${tid}`);
	assert.ok(hi > -1 && ti > -1, '插图划线与备注都要有 block ID');
	assert.ok(ti > hi, '备注应挂在该插图划线之后');
	assert.ok(out.includes('**备注**：产品决策表'), '必须标为「备注」而非「想法」');
	assert.equal(out.includes('**想法**：产品决策表'), false, '不能误标为想法');
});

test('rating 内容为空也必须渲染，不能静默丢弃', () => {
	// 实测：纯评分条目 content 为空串、无 chapterUid、无 range，star 为百分制
	const p = payload({
		highlights: [],
		thoughts: [
			{
				reviewId: 'example-user_rating-001',
				bookId: '3300045871',
				kind: 'rating',
				content: '',
				star: 100,
				createTime: 1666660338,
			},
		],
	});
	const out = renderBookNote(p, opts());
	assert.ok(out.includes(`^${thoughtBlockId('example-user_rating-001')}`), '空内容的评分也要有 block ID');
	assert.ok(out.includes('5/5'), '100% 应换算为 5/5');
	assert.ok(out.includes('100%'), '必须保留原值供核对');
	assert.equal(out.includes('*这本书还没有划线与想法。*'), false, '有 rating 时不能显示为空');
});

test('rating 永不参与划线配对，即使 range 恰好撞上', () => {
	const p = payload({
		thoughts: [
			{
				reviewId: 'rv-rating',
				bookId: '3300045871',
				kind: 'rating',
				content: '',
				star: 80,
				// 故意给一个能撞上 bm-001 的 range
				range: '100-200',
				chapterUid: 34,
				createTime: 1765708900,
			},
		],
	});
	const out = renderBookNote(p, opts());
	const hid = highlightBlockId('bm-001');
	const tid = thoughtBlockId('rv-rating');
	// 评分必须落在「其他想法」兜底组，而不是挂到划线下
	const orphanIdx = out.indexOf('其他想法');
	const tidIdx = out.indexOf(`^${tid}`);
	assert.ok(orphanIdx > -1, '应出现其他想法区');
	assert.ok(tidIdx > orphanIdx, 'rating 应在兜底组内');
	assert.ok(out.includes('4/5'), '80% 应换算为 4/5');
	void hid;
});

test('评分越界与非法值不产出荒谬文本', () => {
	for (const [star, expect] of [
		[0, '0/5（0%）'],
		[100, '5/5（100%）'],
		[-20, '0/5（0%）'],
		[150, '5/5（100%）'],
		[89, '4/5（89%）'],
	]) {
		const p = payload({
			highlights: [],
			thoughts: [
				{ reviewId: 'rv', bookId: 'b', kind: 'rating', content: '', star, createTime: 1 },
			],
		});
		assert.ok(renderBookNote(p, opts()).includes(expect), `star=${star} 应渲染为 ${expect}`);
	}
	// star 缺失的 rating 无法渲染，应整条跳过而不是产出空块
	const p = payload({
		highlights: [],
		thoughts: [{ reviewId: 'rv', bookId: 'b', kind: 'rating', content: '', createTime: 1 }],
	});
	const out = renderBookNote(p, opts());
	assert.equal(out.includes(thoughtBlockId('rv')), false, '无 star 的 rating 不应留下 block ID');
});

test('note 与 thought 在同一划线下共存，各自独立成块', () => {
	const p = payload({
		thoughts: [
			{
				reviewId: 'rv-thought',
				bookId: '3300045871',
				kind: 'thought',
				content: '对原文的想法',
				abstract: '给岁月以文明，而不是给文明以岁月。',
				range: '100-200',
				chapterUid: 34,
				createTime: 1765708900,
			},
			{
				reviewId: 'rv-note',
				bookId: '3300045871',
				kind: 'note',
				content: '插图备注',
				abstract: '',
				range: '100-200',
				chapterUid: 34,
				createTime: 1765709000,
			},
		],
	});
	const out = renderBookNote(p, opts());
	assert.ok(out.includes('**想法**：对原文的想法'));
	assert.ok(out.includes('**备注**：插图备注'));
	// 一个顶层块只能承载一个 ID，两条必须各有独立 block ID
	const thoughtIdx = out.indexOf(`^${thoughtBlockId('rv-thought')}`);
	const noteIdx = out.indexOf(`^${thoughtBlockId('rv-note')}`);
	assert.ok(thoughtIdx > -1, 'thought 必须有 block ID');
	assert.ok(noteIdx > -1, 'note 必须有 block ID');
	// 按 createTime 升序（1765708900 < 1765709000）
	assert.ok(thoughtIdx < noteIdx, '应按创建时间升序，thought 在前');
	// 两条 ID 不得落在同一个顶层块内 —— 中间必须有空行分隔
	const between = out.slice(thoughtIdx, noteIdx);
	assert.ok(between.includes('\n\n'), '两条 block ID 之间必须有空行，否则其中一個 ID 会丢');
});
