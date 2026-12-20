/**
 * block ID 挂载验证。
 *
 * Obsidian 的规则（app.js 里的 ife 函数，已核实）：
 * blockid token 被深度搜索后挂给「包含它的那个顶层块」，
 * 同一块内多个 blockid 时后出现者获胜 —— 也就是说一个块只能留住一个 ID。
 *
 * 这个测试确保渲染结果的结构不会破坏这个约束。
 * 一旦违反，用户用 [[书#^wr-h-xxx]] 引用的划线就会指向错误内容或失效。
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';


import { renderBookNote, DEFAULT_RENDER_OPTIONS } from './.build/render.mjs';
import { DemoDataSource } from './.build/demo.mjs';

const BLOCKID_RE = /^\^([a-zA-Z0-9-]+)$/;

/** 剥掉引用块前缀，拿到行内实际内容 */
function inner(line) {
	return line.replace(/^>\s?/, '').trim();
}

/** 按空行切顶层块（Markdown 语义里空行是块边界） */
function splitBlocks(markdown) {
	const m = /^---\n[\s\S]*?\n---\n/.exec(markdown);
	const body = m ? markdown.slice(m[0].length) : markdown;

	const blocks = [];
	let current = [];
	const flush = () => {
		if (current.some((l) => l.trim() !== '')) blocks.push(current);
		current = [];
	};

	for (const line of body.split('\n')) {
		if (line.trim() === '') {
			flush();
			continue;
		}
		current.push(line);
	}
	flush();
	return blocks;
}

/** 块的 block ID 列表 */
function idsOf(lines) {
	const ids = [];
	for (const line of lines) {
		const m = BLOCKID_RE.exec(inner(line));
		if (m) ids.push(m[1]);
	}
	return ids;
}

/** 块内去掉 blockid 后的正文 */
function bodyOf(lines) {
	return lines
		.filter((l) => !BLOCKID_RE.test(inner(l)))
		.map((l) => inner(l).replace(/^\[!\w+\]\s*/, ''))
		.join(' ')
		.replace(/\s+/g, ' ')
		.trim();
}

/** 分析一份渲染结果 */
function analyze(markdown) {
	const blocks = splitBlocks(markdown).map((lines) => {
		const ids = idsOf(lines);
		return {
			id: ids.length > 0 ? ids[ids.length - 1] : undefined,
			idCount: ids.length,
			body: bodyOf(lines),
		};
	});
	return {
		blocks,
		withId: blocks.filter((b) => b.id),
		conflicts: blocks.filter((b) => b.idCount > 1),
	};
}

async function render(bookId, opts = {}) {
	const ds = new DemoDataSource();
	const p = await ds.book(bookId);
	return renderBookNote(p, { ...DEFAULT_RENDER_OPTIONS, theme: 'card', ...opts });
}

/* ───────────── 测试 ───────────── */

test('block ID：每个顶层块最多一个 ID', async () => {
	for (const id of ['3300045871', '3300020308', '3300069812', '3300091204']) {
		const md = await render(id);
		const { conflicts } = analyze(md);
		assert.equal(
			conflicts.length,
			0,
			`${id} 有 ${conflicts.length} 个块承载多个 ID：${conflicts.map((c) => c.id).join(', ')}`,
		);
	}
});

test('block ID：ID 数量等于划线数 + 想法数', async () => {
	const ds = new DemoDataSource();
	const p = await ds.book('3300045871');
	const md = renderBookNote(p, { ...DEFAULT_RENDER_OPTIONS, theme: 'card' });
	const { withId } = analyze(md);

	const expected = p.highlights.length + p.thoughts.length;
	assert.equal(withId.length, expected, `期望 ${expected} 个 ID，实际 ${withId.length}`);
});

test('block ID：划线 ID 挂在划线原文所在的块', async () => {
	const md = await render('3300045871');
	const { withId } = analyze(md);

	const h = withId.filter((b) => b.id.startsWith('wr-h-'));
	assert.equal(h.length, 5);
	assert.ok(h.some((b) => b.body.includes('给岁月以文明')));
	assert.ok(h.some((b) => b.body.includes('弱小和无知不是生存的障碍')));
	assert.ok(h.some((b) => b.body.includes('红岸基地的天线')));
});

test('block ID：想法 ID 挂在想法内容所在的块', async () => {
	const md = await render('3300045871');
	const { withId } = analyze(md);

	const t = withId.filter((b) => b.id.startsWith('wr-t-'));
	assert.equal(t.length, 4);
	assert.ok(t.some((b) => b.body.includes('文明不是靠延续时间证明自己')));
	assert.ok(t.some((b) => b.body.includes('认知上的傲慢补不了')));
	// 章节点评
	assert.ok(t.some((b) => b.body.includes('虫子从来没有被真正战胜过')));
	// 整本书评
	assert.ok(t.some((b) => b.body.includes('硬科幻的外壳下')));
});

test('block ID：ID 所在块不含其他条目的内容', async () => {
	const md = await render('3300045871');
	const { withId } = analyze(md);

	// 一条划线的块里不应该出现另一条划线的原文
	const geYueSui = withId.find((b) => b.body.includes('给岁月以文明'));
	assert.ok(geYueSui);
	assert.ok(!geYueSui.body.includes('弱小和无知'), '一个块混进了两条划线');

	// 想法块里不应有划线原文
	const thought = withId.find((b) => b.body.includes('文明不是靠延续时间证明自己'));
	assert.ok(thought);
	assert.ok(!thought.body.includes('给岁月以文明'), '想法块混进了划线原文');
});

test('block ID：三套模板都满足约束', async () => {
	for (const theme of ['card', 'minimal', 'academic']) {
		const md = await render('3300045871', { theme });
		const { conflicts, withId } = analyze(md);
		assert.equal(conflicts.length, 0, `${theme} 主题有 ID 冲突`);
		assert.equal(withId.length, 9, `${theme} 主题 ID 数量不对`);
	}
});

test('block ID：ID 全部唯一，无重复', async () => {
	const md = await render('3300045871');
	const { withId } = analyze(md);
	const ids = withId.map((b) => b.id);
	assert.equal(new Set(ids).size, ids.length, `有重复 ID：${ids.join(', ')}`);
});

test('block ID：ID 格式全部合法', async () => {
	const md = await render('3300045871');
	const { withId } = analyze(md);
	for (const b of withId) {
		assert.match(b.id, /^wr-[ht]-[0-9a-f]{8}$/, `非法 ID: ${b.id}`);
	}
});

test('block ID：同一本书两次渲染，ID 完全一致（跨版本稳定）', async () => {
	const a = await render('3300045871');
	const b = await render('3300045871');
	const idsA = analyze(a).withId.map((x) => x.id).sort();
	const idsB = analyze(b).withId.map((x) => x.id).sort();
	assert.deepEqual(idsA, idsB);
});

test('block ID：换模板不改变 ID', async () => {
	const card = analyze(await render('3300045871', { theme: 'card' }))
		.withId.map((x) => x.id)
		.sort();
	const minimal = analyze(await render('3300045871', { theme: 'minimal' }))
		.withId.map((x) => x.id)
		.sort();
	assert.deepEqual(card, minimal, '模板切换改变了 block ID，会破坏已有引用');
});

test('block ID：图片占位符开关不改变 ID', async () => {
	const on = analyze(await render('3300045871', { stripImagePlaceholders: false }))
		.withId.map((x) => x.id)
		.sort();
	const off = analyze(await render('3300045871', { stripImagePlaceholders: true }))
		.withId.map((x) => x.id)
		.sort();
	assert.deepEqual(on, off);
});

test('block ID：无划线的书不产生 ID', async () => {
	const ds = new DemoDataSource();
	// 有声书专辑没有划线
	const p = await ds.book('3300445566');
	assert.equal(p.highlights.length, 0);
	const md = renderBookNote(p, { ...DEFAULT_RENDER_OPTIONS, theme: 'card' });
	const { withId } = analyze(md);
	assert.equal(withId.length, 0);
});

test('block ID：渲染结果可被真实解析器接受（结构自检）', async () => {
	const md = await render('3300045871');
	// frontmatter 闭合
	assert.ok(md.startsWith('---\n'));
	assert.ok(/\n---\n/.test(md.slice(4)));
	// 区域标记成对
	const markers = [
		['<!-- weread:meta:begin -->', '<!-- weread:meta:end -->'],
		['<!-- weread:highlights:begin -->', '<!-- weread:highlights:end -->'],
	];
	for (const [b, e] of markers) {
		assert.ok(md.includes(b), `缺 ${b}`);
		assert.ok(md.includes(e), `缺 ${e}`);
		assert.ok(md.indexOf(b) < md.indexOf(e), `${b} 应在 ${e} 之前`);
	}

});
