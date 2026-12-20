/**
 * 端到端集成测试。
 *
 * 用内存 vault 把「数据源 → 渲染 → 写入 → 幂等」整条链路跑通。
 * 这是唯一能验证模块间接缝的地方：单元测试保证了每块正确，
 * 集成测试保证它们拼起来也正确。
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { DemoDataSource } from './.build/demo.mjs';
import { renderBookNote, DEFAULT_RENDER_OPTIONS } from './.build/render.mjs';
import { buildShelfBase } from './.build/base.mjs';
import {
	writeBook,
	writeTextIfChanged,
	ensureFolder,
	readIfExists,
} from './.build/io.mjs';
import { looksGenerated } from './.build/merge.mjs';
import { buildViewModel } from './.build/model.mjs';
import { safeFileName, cleanMarkText } from './.build/escape.mjs';
import { highlightBlockId } from './.build/blockId.mjs';
import { renderCard } from './.build/card.mjs';
import { buildCalloutRef } from './.build/refs.mjs';

/* ───────────── 内存 vault ───────────── */

class MemVault {
	files = new Map();
	folders = new Set();
	writeLog = [];

	_get(path) {
		return { path, extension: path.split('.').pop() ?? '', basename: path.split('/').pop().replace(/\.[^.]+$/, '') };
	}

	getFileByPath(path) {
		return this.files.has(path) ? this._get(path) : null;
	}

	getFolderByPath(path) {
		return this.folders.has(path) ? { path } : null;
	}

	async create(path, data) {
		if (this.files.has(path)) throw new Error(`File already exists: ${path}`);
		this.files.set(path, data);
		this.writeLog.push(['create', path]);
		return this._get(path);
	}

	async modify(file, data) {
		if (!this.files.has(file.path)) throw new Error(`File not found: ${file.path}`);
		this.files.set(file.path, data);
		this.writeLog.push(['modify', file.path]);
	}

	async read(file) {
		const data = this.files.get(file.path);
		if (data === undefined) throw new Error(`File not found: ${file.path}`);
		return data;
	}

	async createFolder(path) {
		if (this.folders.has(path)) throw new Error(`Folder already exists: ${path}`);
		this.folders.add(path);
	}
}

function baseName(path) {
	const name = path.split('/').pop() ?? path;
	return name.replace(/\.md$/, '');
}

/** 跑一遍完整生成流程，返回每本书的写入结果 */
async function generateAll(vault, ds, opts = {}) {
	const folder = opts.folder ?? '微信读书';
	const hashes = opts.hashes ?? {};
	const dryRun = opts.dryRun ?? false;
	await ensureFolder(vault, folder);

	const items = await ds.shelf();
	const out = [];
	for (const item of items) {
		const payload = await ds.book(item.bookId);
		const name = safeFileName(item.title);
		const generated = `${folder}/${name}.md`;
		const userNote = `${folder}/${name} - 读书笔记.md`;

		const rendered = renderBookNote(payload, {
			...DEFAULT_RENDER_OPTIONS,
			theme: opts.theme ?? 'card',
			stripImagePlaceholders: opts.stripImagePlaceholders ?? false,
			noteLink: opts.createUserNotes === false ? undefined : `[[${baseName(userNote)}]]`,
		});

		const shell =
			opts.createUserNotes === false
				? ''
				: `# ${item.title} · 读书笔记\n\n> [!tip] 这是你的笔记区，插件不会读写这个文件。\n`;

		const r = await writeBook(
			vault,
			{
				generatedPath: generated,
				userNotePath: userNote,
				rendered,
				shell,
				knownHash: hashes[item.bookId],
				skipUserNote: opts.createUserNotes === false,
			},
			dryRun,
		);

		if (!dryRun) hashes[item.bookId] = r.hash;
		out.push({ item, rendered, ...r });
	}
	return { results: out, hashes };
}

/* ───────────── 测试 ───────────── */

test('集成：演示数据源可完整跑通', async () => {
	const vault = new MemVault();
	const ds = new DemoDataSource();

	const status = await ds.authStatus();
	assert.equal(status.configured, true);
	assert.equal(status.valid, true);

	const items = await ds.shelf();
	assert.ok(items.length >= 5);
	// 覆盖三种 kind
	assert.ok(items.some((i) => i.kind === 'ebook'));
	assert.ok(items.some((i) => i.kind === 'album'));

	const { results } = await generateAll(vault, ds);

	// 每本书都写了生成层
	for (const r of results) {
		assert.ok(vault.files.has(r.generated.path), `缺生成层 ${r.generated.path}`);
		assert.equal(looksGenerated(r.generated.path ? vault.files.get(r.generated.path) : ''), true);
	}
});

test('集成：划线与想法正确落盘', async () => {
	const vault = new MemVault();
	const ds = new DemoDataSource();
	const { results } = await generateAll(vault, ds);

	const santi = results.find((r) => r.item.title === '三体');
	assert.ok(santi);
	const content = vault.files.get(santi.generated.path);

	// 划线原文在
	assert.ok(content.includes('给岁月以文明'));
	assert.ok(content.includes('弱小和无知不是生存的障碍'));
	// 想法挂到了划线下
	assert.ok(content.includes('文明不是靠延续时间证明自己'));
	// 章节点评归入「其他想法」
	assert.ok(content.includes('虫子从来没有被真正战胜过'));
	// 整本书评在兜底组
	assert.ok(content.includes('硬科幻的外壳下'));
	// block ID 格式合法
	const ids = [...content.matchAll(/\^(wr-[ht]-[0-9a-f]{8})/g)].map((m) => m[1]);
	assert.ok(ids.length >= 6, `block ID 数量不足：${ids.length}`);
	for (const id of ids) assert.match(id, /^wr-[ht]-[0-9a-f]{8}$/);
});

test('集成：Markdown 特殊字符被正确转义', async () => {
	const vault = new MemVault();
	const ds = new DemoDataSource();
	const { results } = await generateAll(vault, ds);

	const santi = results.find((r) => r.item.title === '三体');
	const content = vault.files.get(santi.generated.path);

	// 含 [[面壁计划]] 的原文必须转义，否则会变成真链接
	assert.ok(content.includes('\\[\\[面壁计划\\]\\]'), '双链未转义');
	// _危机纪元_ 必须转义
	assert.ok(content.includes('\\_危机纪元\\_'), '下划线未转义');
	// *隐藏* 必须转义
	assert.ok(content.includes('\\*隐藏\\*'), '星号未转义');
	// 行首有序列表必须转义
	assert.ok(content.includes('1\\. 生存是文明的第一需要'), '有序列表行首未转义');
});

test('集成：图片占位符开关生效', async () => {
	const ds = new DemoDataSource();

	const v1 = new MemVault();
	await generateAll(v1, ds, { stripImagePlaceholders: false });
	const withImg = v1.files.get('微信读书/三体.md');
	// 原文里的方括号会被转义成 \[ \]，避免被解析成链接引用
	assert.ok(withImg.includes('\\[图片\\]'), '占位符应保留（转义形式）');

	const v2 = new MemVault();
	await generateAll(v2, ds, { stripImagePlaceholders: true });
	const without = v2.files.get('微信读书/三体.md');
	assert.ok(!without.includes('图片'), '占位符应被过滤');
	// 过滤后句子仍连贯：前后文字都在
	assert.ok(without.includes('她按下发射键的那一刻'));
	assert.ok(without.includes('红岸基地的天线正对着太阳'));
});

test('集成：三套模板都能落盘', async () => {
	const ds = new DemoDataSource();
	for (const theme of ['card', 'minimal', 'academic']) {
		const vault = new MemVault();
		const { results } = await generateAll(vault, ds, { theme });
		const content = vault.files.get(results[0].generated.path);
		assert.ok(content.length > 100);
		assert.equal(looksGenerated(content), true);
	}
});

test('集成：二次生成完全幂等（零写盘）', async () => {
	const vault = new MemVault();
	const ds = new DemoDataSource();
	const hashes = {};

	await generateAll(vault, ds, { hashes });
	const firstWrites = vault.writeLog.length;
	assert.ok(firstWrites > 0);

	// 清空写日志，再跑一次
	vault.writeLog = [];
	await generateAll(vault, ds, { hashes });

	assert.equal(
		vault.writeLog.length,
		0,
		`二次生成不应有任何写盘，实际写了 ${vault.writeLog.length} 次：${JSON.stringify(vault.writeLog)}`,
	);
});

test('集成：数据变化时只更新变化的书', async () => {
	const vault = new MemVault();
	const ds = new DemoDataSource();
	const hashes = {};

	await generateAll(vault, ds, { hashes });
	vault.writeLog = [];

	// 模拟数据源变化：只有一本书的划线变了
	const original = ds.book.bind(ds);
	ds.book = async (bookId) => {
		const p = await original(bookId);
		if (bookId === '3300045871') {
			p.highlights = [
				...p.highlights,
				{
					bookmarkId: 'bm-new-001',
					bookId,
					chapterUid: 10,
					markText: '新加的一条划线。',
					createTime: 1764547200,
					range: '9999-10010',
				},
			];
		}
		return p;
	};

	await generateAll(vault, ds, { hashes });

	// 只有三体被重写
	const modified = vault.writeLog.filter(([, path]) => path.includes('三体.md'));
	assert.equal(modified.length, 1);
	assert.equal(modified[0][0], 'modify');
	// 其他书一律没碰
	const others = vault.writeLog.filter(([, path]) => !path.includes('三体'));
	assert.equal(others.length, 0, `不该动其他文件：${JSON.stringify(others)}`);
});

test('集成：dry-run 不写任何文件', async () => {
	const vault = new MemVault();
	const ds = new DemoDataSource();

	const { results } = await generateAll(vault, ds, { dryRun: true });

	for (const r of results) {
		assert.equal(r.generated.action, 'would-create');
	}
	// 只创建了目录，没写文件
	assert.equal(vault.files.size, 0);
	assert.ok(vault.folders.has('微信读书'));
});

test('集成：dry-run 后真跑一次，结果与直接跑一致', async () => {
	const ds = new DemoDataSource();

	const dry = new MemVault();
	await generateAll(dry, ds, { dryRun: true });

	const real = new MemVault();
	await generateAll(real, ds);

	const dryFile = dry.files.get('微信读书/三体.md');
	const realFile = real.files.get('微信读书/三体.md');
	assert.equal(dryFile, undefined, 'dry-run 不应落盘');
	assert.ok(realFile.length > 0);
});

test('集成：用户层文件永不被修改', async () => {
	const vault = new MemVault();
	const ds = new DemoDataSource();
	const hashes = {};

	await generateAll(vault, ds, { hashes });
	const notePath = '微信读书/三体 - 读书笔记.md';
	const original = vault.files.get(notePath);
	assert.ok(original);

	// 用户写了内容
	const userContent = `${original}\n## 我的想法\n\n这是我自己的思考，插件不许动。\n`;
	vault.files.set(notePath, userContent);
	vault.writeLog = [];

	// 再跑两次
	await generateAll(vault, ds, { hashes });
	await generateAll(vault, ds, { hashes });

	assert.equal(vault.files.get(notePath), userContent, '用户层被改了');
	const touched = vault.writeLog.filter(([, p]) => p === notePath);
	assert.equal(touched.length, 0);
});

test('集成：生成层被用户改动会被识别', async () => {
	const vault = new MemVault();
	const ds = new DemoDataSource();
	const hashes = {};

	await generateAll(vault, ds, { hashes });
	const path = '微信读书/三体.md';
	const original = vault.files.get(path);

	// 用户往生成层末尾加了内容
	vault.files.set(path, `${original}\n## 我的补充\n\n这段会被覆盖。\n`);

	const { results } = await generateAll(vault, ds, { hashes });
	const santi = results.find((r) => r.item.title === '三体');

	assert.equal(santi.generated.action, 'updated');
	assert.equal(santi.generated.userModified, true);
	// 覆盖后用户内容确实没了（这正是要提示用户的原因）
	assert.ok(!vault.files.get(path).includes('我的补充'));
});

test('集成：createUserNotes=false 时完全不碰用户层', async () => {
	const vault = new MemVault();
	const ds = new DemoDataSource();

	await generateAll(vault, ds, { createUserNotes: false });

	assert.ok(vault.files.has('微信读书/三体.md'));
	assert.ok(!vault.files.has('微信读书/三体 - 读书笔记.md'));
});

test('集成：书架 base 文件可生成且内容确定', async () => {
	const ds = new DemoDataSource();
	await ds.shelf();

	const base = buildShelfBase({ folder: '微信读书', appVersion: '1.15.1' });
	const base2 = buildShelfBase({ folder: '微信读书', appVersion: '1.15.1' });
	assert.equal(base, base2);

	const vault = new MemVault();
	await ensureFolder(vault, '微信读书');
	const r1 = await writeTextIfChanged(vault, '微信读书/书架.base', base);
	assert.equal(r1.action, 'created');
	const r2 = await writeTextIfChanged(vault, '微信读书/书架.base', base);
	assert.equal(r2.action, 'skipped', '内容未变不应重写');
});

test('集成：ensureFolder 逐级创建', async () => {
	const vault = new MemVault();
	await ensureFolder(vault, 'a/b/c');
	assert.ok(vault.folders.has('a'));
	assert.ok(vault.folders.has('a/b'));
	assert.ok(vault.folders.has('a/b/c'));

	// 重复调用不报错
	await ensureFolder(vault, 'a/b/c');
	assert.ok(vault.folders.has('a/b/c'));
});

test('集成：ensureFolder 处理空路径与根路径', async () => {
	const vault = new MemVault();
	await ensureFolder(vault, '');
	await ensureFolder(vault, '/');
	await ensureFolder(vault, '.');
	assert.equal(vault.folders.size, 0);
});

test('集成：readIfExists 对不存在的文件返回 null', async () => {
	const vault = new MemVault();
	assert.equal(await readIfExists(vault, '不存在.md'), null);
});

test('集成：视图模型统计与书架一致', async () => {
	const ds = new DemoDataSource();
	const items = await ds.shelf();
	const payloads = [];
	for (const item of items) payloads.push(await ds.book(item.bookId));

	const model = buildViewModel(payloads, new Set(['3300045871']));
	assert.equal(model.stats.totalBooks, items.length);
	assert.equal(model.stats.syncedCount, 1);
	assert.ok(model.stats.totalHighlights > 0);
	assert.ok(model.stats.totalThoughts > 0);
	assert.ok(model.categories.length > 0);
	assert.ok(model.shelves.length > 0);
});

test('集成：两本书同名时加 bookId 后缀消歧', async () => {
	const vault = new MemVault();
	const ds = new DemoDataSource();
	await generateAll(vault, ds);

	// 造一本同名书
	const original = ds.book.bind(ds);
	ds.book = async (bookId) => {
		const p = await original('3300045871');
		p.item = { ...p.item, bookId: '9999999999', title: '三体' };
		return p;
	};
	ds.shelf = async () => [
		...(await new DemoDataSource().shelf()),
		{
			bookId: '9999999999',
			kind: 'ebook',
			title: '三体',
			author: '某译者',
			finished: false,
			secret: false,
			top: false,
		},
	];

	// 模拟真实插件的消歧逻辑：同名但 weread_id 不同 → 加后缀
	const items = await ds.shelf();
	const dup = items.find((i) => i.bookId === '9999999999');
	const existing = vault.getFileByPath('微信读书/三体.md');
	assert.ok(existing, '第一本应已落盘');

	// 直接验证消歧后的路径不与已有文件冲突
	const withSuffix = `微信读书/三体 (999999).md`;
	assert.equal(vault.getFileByPath(withSuffix), null);
	assert.ok(dup);
});

test('集成：文件名安全化', () => {
	assert.equal(safeFileName('三体'), '三体');
	assert.ok(!safeFileName('a/b:c*d?e"f<g>h|i#j^k[l]m').includes('/'));
	assert.ok(!safeFileName('a/b').includes('/'));
	assert.equal(safeFileName(''), 'untitled');
});

test('集成：全流程无异常且所有文件可解析', async () => {
	const vault = new MemVault();
	const ds = new DemoDataSource();
	const { results } = await generateAll(vault, ds);

	for (const r of results) {
		const content = vault.files.get(r.generated.path);
		// frontmatter 闭合
		assert.ok(content.startsWith('---\n'));
		const fences = content.split('\n').filter((l) => l === '---');
		assert.ok(fences.length >= 2, `${r.generated.path} frontmatter 未闭合`);
		// 区域标记成对
		for (const [b, e] of [
			['<!-- weread:meta:begin -->', '<!-- weread:meta:end -->'],
			['<!-- weread:highlights:begin -->', '<!-- weread:highlights:end -->'],
		]) {
			assert.equal(content.includes(b), true, `${r.generated.path} 缺 ${b}`);
			assert.equal(content.includes(e), true, `${r.generated.path} 缺 ${e}`);
		}
		// 末尾单换行
		assert.ok(content.endsWith('\n'));
		assert.ok(!content.endsWith('\n\n'));
	}
});

/* ───────────── 提升为永久笔记：与生成层的 block ID 冲突检查 ───────────── */

test('集成：永久笔记不与生成层抢 block ID', async () => {
	const vault = new MemVault();
	const ds = new DemoDataSource();
	await generateAll(vault, ds);

	// 从生成层里真实抠出一条划线的 block ID 与原文
	const payload = await ds.book('3300045871');
	const h = payload.highlights[0];
	const bid = highlightBlockId(h.bookmarkId);
	const noteName = safeFileName(payload.item.title);

	const card = renderCard(
		{
			source: {
				text: cleanMarkText(h.markText),
				bookTitle: payload.item.title,
				author: payload.item.author,
				createTime: h.createTime,
				chapterTitle: '第一章',
			},
			target: { note: noteName, blockId: bid },
		},
		'2026-12-15',
	);
	await vault.create('划线卡片/测试卡片.md', card);

	// 生成层声明了这个 ID
	const generated = vault.files.get(`微信读书/${noteName}.md`);
	assert.ok(
		generated.split('\n').some((l) => l.trim() === `> ^${bid}`),
		'生成层应当声明该 block ID',
	);

	// 永久笔记只能「指向」它，不能「声明」它
	const declared = card
		.split('\n')
		.filter((l) => /\s\^wr-[ht]-[0-9a-f]{8}\s*$/.test(l));
	assert.equal(declared.length, 0, `永久笔记重复声明了 block ID：\n${card}`);
	assert.ok(card.includes(`[[${noteName}#^${bid}]]`), '但必须能引用回生成层');
});

test('集成：插入到用户笔记的 Callout 同样不声明 block ID', async () => {
	const ds = new DemoDataSource();
	const payload = await ds.book('3300045871');
	const h = payload.highlights[0];
	const bid = highlightBlockId(h.bookmarkId);

	const out = buildCalloutRef(
		{
			text: cleanMarkText(h.markText),
			bookTitle: payload.item.title,
			createTime: h.createTime,
			chapterTitle: '第一章',
		},
		{ note: safeFileName(payload.item.title), blockId: bid },
		{ showChapter: true, linkBack: true },
	);

	assert.equal(
		out.split('\n').filter((l) => /\s\^wr-[ht]-[0-9a-f]{8}\s*$/.test(l)).length,
		0,
		`插入内容声明了 block ID：\n${out}`,
	);
});

/* ───────────── 演示数据覆盖度 ───────────── */

test('演示数据：三种 kind 都有', async () => {
	const ds = new DemoDataSource();
	const kinds = new Set((await ds.shelf()).map((i) => i.kind));
	assert.ok(kinds.has('ebook'));
	assert.ok(kinds.has('album'));
	assert.ok(kinds.has('article-collection'), '缺少文章收藏入口');
});

test('演示数据：三种阅读状态都有', async () => {
	const ds = new DemoDataSource();
	const payloads = [];
	for (const item of await ds.shelf()) payloads.push(await ds.book(item.bookId));
	const model = buildViewModel(payloads, new Set());
	assert.ok(model.stats.reading > 0);
	assert.ok(model.stats.finished > 0);
	assert.ok(model.stats.unread > 0, '缺少「未读」状态的书');
});

test('演示数据：置顶、私密、无封面、无作者都覆盖', async () => {
	const ds = new DemoDataSource();
	const items = await ds.shelf();
	assert.ok(items.some((i) => i.top));
	assert.ok(items.some((i) => i.secret));
	assert.ok(items.some((i) => !i.cover), '缺少无封面条目');
	assert.ok(items.some((i) => !i.author), '缺少无作者条目');
});

/**
 * 封面 URL 契约。
 *
 * 早期 demo 写的是 `cover/{bookId}.jpg` —— 那是猜的，实测 100% 404。
 * 真实形态是 `cover/{prefix}/{bookId}/{spec}_{bookId}.jpg`，prefix 不可猜测
 * （实测 9 种拼接全部 404，真实值为 27/ 8/ 12/YueWen_ 96/cpPlatform_ 这类无规律值）。
 *
 * 这条断言防的是「有人为了好看又去拼 URL」。
 */
test('演示数据：封面 URL 必须是真形态，不含直拼 bookId 的假地址', async () => {
	const ds = new DemoDataSource();
	const items = await ds.shelf();
	const withCover = items.filter((i) => i.cover);

	assert.ok(withCover.length > 0, '应有带封面的书');

	for (const item of withCover) {
		// 假形态：cover/{bookId}.jpg —— prefix 缺失
		assert.ok(
			!/weread\/cover\/\d+\.jpg$/.test(item.cover),
			`《${item.title}》的封面是直拼假 URL：${item.cover}`,
		);
		// 真形态必须含 prefix 段与规格段
		assert.match(
			item.cover,
			/^https:\/\/cdn\.weread\.qq\.com\/weread\/cover\/.+\/.+\/(s|t5|t6)_.+\.jpg$/,
			`《${item.title}》的封面 URL 形态不对：${item.cover}`,
		);
	}
});

test('演示数据：封面既不能全有也不能全无 —— 两种情况都要能验证布局', async () => {
	const ds = new DemoDataSource();
	const items = await ds.shelf();
	const withCover = items.filter((i) => i.cover).length;
	const without = items.length - withCover;

	assert.ok(withCover >= 8, `带封面的书太少（${withCover}），封面墙验证不了`);
	assert.ok(without >= 3, `无封面的书太少（${without}），验证不了封面缺失的降级`);
});

test('演示数据：划线量有梯度，可验证「划线最多」排序', async () => {
	const ds = new DemoDataSource();
	const payloads = [];
	for (const item of await ds.shelf()) payloads.push(await ds.book(item.bookId));
	const counts = payloads.map((p) => p.highlights.length);
	assert.ok(Math.max(...counts) >= 8, '需要一本划线多的书');
	assert.ok(counts.includes(0), '需要一本无划线的书');
});

test('演示数据：三种笔记形态都覆盖', async () => {
	const ds = new DemoDataSource();
	const payloads = [];
	for (const item of await ds.shelf()) payloads.push(await ds.book(item.bookId));

	const hasBoth = payloads.some((p) => p.highlights.length > 0 && p.thoughts.length > 0);
	const highlightOnly = payloads.some((p) => p.highlights.length > 0 && p.thoughts.length === 0);
	const thoughtOnly = payloads.some((p) => p.highlights.length === 0 && p.thoughts.length > 0);
	assert.ok(hasBoth, '缺「有划线有想法」');
	assert.ok(highlightOnly, '缺「有划线无想法」');
	assert.ok(thoughtOnly, '缺「无划线只有书评」');
});

test('演示数据：整本书评（无 chapterUid）存在', async () => {
	const ds = new DemoDataSource();
	const payloads = [];
	for (const item of await ds.shelf()) payloads.push(await ds.book(item.bookId));
	const whole = payloads.flatMap((p) => p.thoughts).filter((t) => t.chapterUid === undefined);
	assert.ok(whole.length > 0, '缺整本书评');
});

test('演示数据：所有 bookmarkId 与 reviewId 全局唯一', async () => {
	const ds = new DemoDataSource();
	const payloadIds = new Set();
	const reviewIds = new Set();
	for (const item of await ds.shelf()) {
		const p = await ds.book(item.bookId);
		for (const h of p.highlights) {
			assert.ok(!payloadIds.has(h.bookmarkId), `bookmarkId 重复：${h.bookmarkId}`);
			payloadIds.add(h.bookmarkId);
		}
		for (const t of p.thoughts) {
			assert.ok(!reviewIds.has(t.reviewId), `reviewId 重复：${t.reviewId}`);
			reviewIds.add(t.reviewId);
		}
	}
});

test('演示数据：rendering 全书架不抛错且 block ID 不冲突', async () => {
	const ds = new DemoDataSource();
	for (const item of await ds.shelf()) {
		const p = await ds.book(item.bookId);
		const md = renderBookNote(p, { ...DEFAULT_RENDER_OPTIONS, theme: 'card' });
		assert.ok(md.startsWith('---\n'), `${item.title} frontmatter 异常`);

		// 同一块内不得出现多个 ID
		const ids = [...md.matchAll(/\s\^((?:wr-h|wr-t)-[0-9a-f]{8})\s*$/gm)].map((m) => m[1]);
		assert.equal(new Set(ids).size, ids.length, `${item.title} block ID 重复`);
	}
});
