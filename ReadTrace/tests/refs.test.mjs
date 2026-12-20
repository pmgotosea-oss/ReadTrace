/**
 * 引用形态与永久笔记的测试。
 *
 * 最关键的一条断言：插入到用户文件的内容里**不能出现 `^blockId` 行**。
 * 一旦出现，同一个 block ID 会在生成层与用户文件各注册一次，
 * Obsidian 解析引用时会在两者间随机选一个，另一个引用静默失效。
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
	buildCalloutRef,
	buildPlainQuote,
	buildRefLink,
	withBreathingRoom,
} from './.build/refs.mjs';
import { deriveCardTitle, renderCard, resolveCardName, cardFileName } from './.build/card.mjs';

const TARGET = { note: '三体', blockId: 'wr-h-3f8a2c1d' };
const SOURCE = {
	text: '给岁月以文明，而不是给文明以岁月。',
	bookTitle: '三体',
	author: '刘慈欣',
	createTime: 1796083200,
	chapterTitle: '第一章 疯狂年代',
};

/** 提取所有「行尾 block ID」出现的位置 */
function blockIdLines(text) {
	return text.split('\n').filter((l) => /\s\^wr-[ht]-[0-9a-f]{8}\s*$/.test(l));
}

test('buildRefLink：link 与 embed', () => {
	assert.equal(buildRefLink(TARGET, 'link'), '[[三体#^wr-h-3f8a2c1d]]');
	assert.equal(buildRefLink(TARGET, 'embed'), '![[三体#^wr-h-3f8a2c1d]]');
});

test('buildRefLink：书名里的特殊字符不会提前闭合链接', () => {
	const out = buildRefLink({ note: '书名[[带]]括号#锚点', blockId: 'wr-h-1' }, 'link');
	// 链接体内不应出现裸的 ]] 或 # 之外的第二个 #
	assert.ok(!out.slice(2, -2).includes(']]'), `出现提前闭合：${out}`);
});

test('buildRefLink：非法 blockId 被清掉后返回空串', () => {
	assert.equal(buildRefLink({ note: '三体', blockId: '###' }, 'link'), '');
	assert.equal(buildRefLink({ note: '', blockId: 'wr-h-1' }, 'link'), '');
});

test('Callout 引用不含 block ID 行 —— 这是本模块最重要的一条', () => {
	const out = buildCalloutRef(SOURCE, TARGET, { showChapter: true, linkBack: true });
	assert.equal(blockIdLines(out).length, 0, `插入内容里出现了 block ID 行：\n${out}`);
	// 但链接可以指向 ID（指向是安全的，声明才危险）
	assert.ok(out.includes('[[三体#^wr-h-3f8a2c1d]]'));
});

test('Callout 引用结构正确', () => {
	const out = buildCalloutRef(SOURCE, TARGET, { showChapter: true });
	const lines = out.split('\n');
	assert.match(lines[0], /^> \[!quote\] \d{4}-\d{2}-\d{2} · 三体 · 第一章 疯狂年代$/);
	assert.ok(lines.slice(1).every((l) => l.startsWith('>')), '正文每行都应在引用块内');
});

test('Callout 引用：showChapter 关闭时不带章节', () => {
	const out = buildCalloutRef(SOURCE, TARGET, { showChapter: false });
	assert.ok(!out.includes('疯狂年代'));
});

test('Callout 引用：linkBack 为 false 时不回链', () => {
	const out = buildCalloutRef(SOURCE, TARGET, { linkBack: false });
	assert.ok(!out.includes('来源：'));
});

test('纯引用块同样不含 block ID', () => {
	const out = buildPlainQuote(SOURCE);
	assert.equal(blockIdLines(out).length, 0);
	assert.ok(out.startsWith('> '));
});

test('引用块内的原文特殊字符被转义', () => {
	const out = buildPlainQuote({ ...SOURCE, text: '他说 *别* 用 _下划线_ 和 `反引号`' });
	assert.ok(out.includes('\\*别\\*'));
	assert.ok(out.includes('\\_下划线\\_'));
	assert.ok(out.includes('\\`反引号\\`'));
});

test('原文自带 > 不会造成引用块嵌套', () => {
	const out = buildPlainQuote({ ...SOURCE, text: '原文 > 里的尖括号' });
	assert.ok(out.includes('\\>'));
	// 每一行只能有一个前导 '> '
	for (const line of out.split('\n')) {
		assert.ok(!/^>\s*>/.test(line), `出现嵌套引用：${line}`);
	}
});

test('空文本返回空串，不产出残缺结构', () => {
	assert.equal(buildCalloutRef({ ...SOURCE, text: '   ' }, TARGET), '');
	assert.equal(buildPlainQuote({ ...SOURCE, text: '' }), '');
});

test('withBreathingRoom：只在需要时补空行', () => {
	assert.equal(withBreathingRoom('X', '', ''), 'X');
	assert.equal(withBreathingRoom('X', '\n', '\n'), 'X');
	assert.equal(withBreathingRoom('X', '字', ''), '\n\nX');
	assert.equal(withBreathingRoom('X', '', '字'), 'X\n\n');
	assert.equal(withBreathingRoom('', 'a', 'b'), '');
});

/* ───────────── 永久笔记 ───────────── */

test('deriveCardTitle：优先在句读处断开', () => {
	assert.equal(deriveCardTitle('给岁月以文明，而不是给文明以岁月。后面还有很长一段话'), '给岁月以文明，而不是给文明以岁月');
});

test('deriveCardTitle：无句读时机械截断到 24 字', () => {
	const long = '一'.repeat(50);
	assert.equal(deriveCardTitle(long).length, 24);
});

test('deriveCardTitle：空文本兜底', () => {
	assert.equal(deriveCardTitle('   '), '未命名划线');
});

test('renderCard：frontmatter 契约', () => {
	const out = renderCard({ source: SOURCE, target: TARGET }, '2026-12-15');
	assert.ok(out.startsWith('---\n'));
	assert.match(out, /^type: weread-card$/m);
	assert.match(out, /^source_book: "\[\[三体\]\]"$/m);
	assert.match(out, /^source_block: "wr-h-3f8a2c1d"$/m);
	assert.match(out, /^source_chapter: "第一章 疯狂年代"$/m);
	assert.match(out, /^source_date: \d{4}-\d{2}-\d{2}$/m);
	assert.match(out, /^created: 2026-12-15$/m);
});

test('renderCard：正文用 block 引用回指生成层', () => {
	const out = renderCard({ source: SOURCE, target: TARGET }, '2026-12-15');
	assert.ok(out.includes('来源：[[三体#^wr-h-3f8a2c1d]]'));
	assert.ok(out.includes('## 我的想法'), '必须留出用户自己的思考区');
});

test('renderCard：正文本身不声明 block ID', () => {
	const out = renderCard({ source: SOURCE, target: TARGET }, '2026-12-15');
	assert.equal(blockIdLines(out).length, 0, `永久笔记声明了 block ID：\n${out}`);
});

test('renderCard：同一输入产出字节级相同', () => {
	const a = renderCard({ source: SOURCE, target: TARGET }, '2026-12-15');
	const b = renderCard({ source: SOURCE, target: TARGET }, '2026-12-15');
	assert.equal(a, b);
});

test('renderCard：用户给的标题优先', () => {
	const out = renderCard({ source: SOURCE, target: TARGET, title: '我的标题' }, '2026-12-15');
	assert.ok(out.includes('# 我的标题'));
});

test('renderCard：标题里的特殊字符被清洗，不破坏 frontmatter', () => {
	const out = renderCard({ source: SOURCE, target: TARGET, title: '带"引号"和:冒号' }, '2026-12-15');
	// 标题只进正文不进 frontmatter，frontmatter 结构必须完好
	const fm = out.split('---')[1];
	assert.ok(out.includes('# 带"引号"和:冒号'));
	for (const line of fm.split('\n')) {
		if (!line.trim()) continue;
		assert.match(line, /^[a-z_]+: /, `frontmatter 行结构被破坏：${line}`);
	}
});

test('resolveCardName：避开已有文件名', () => {
	assert.equal(resolveCardName('标题', new Set()), '标题');
	assert.equal(resolveCardName('标题', new Set(['标题'])), '标题 2');
	assert.equal(resolveCardName('标题', new Set(['标题', '标题 2'])), '标题 3');
});

test('cardFileName：序号从 2 起且不与无序号版冲突', () => {
	assert.equal(cardFileName('标题', 0), '标题');
	assert.equal(cardFileName('标题', 2), '标题 2');
});

test('resolveCardName：书名带文件系统非法字符时安全化', () => {
	const name = resolveCardName('A/B:C*D?E"F<G>H|I', new Set());
	assert.ok(!/[\\/:*?"<>|]/.test(name), `文件名含非法字符：${name}`);
});
