/**
 * 本地收藏 / 已处理状态的测试。
 *
 * 核心不变式：
 * 1. 切换收藏是纯函数，不改入参 —— 否则视图里会出现「点了没反应」。
 * 2. 状态变化时其余记录必须原样保留 —— 否则会连带丢掉别的收藏。
 * 3. 清空后不留空分组 —— 否则 data.json 会被空对象撑大。
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
	EMPTY_STORE,
	getMark,
	handledCount,
	isHandled,
	isStarred,
	markHandled,
	normalizeStore,
	starredCount,
	starredIds,
	toggleStar,
} from './.build/marks.mjs';

const BOOK = '3300045871';
const H1 = 'wr-h-11111111';
const H2 = 'wr-h-22222222';

test('空存储上的一切查询都安全', () => {
	assert.equal(isStarred(EMPTY_STORE, BOOK, H1), false);
	assert.equal(isHandled(EMPTY_STORE, BOOK, H1), false);
	assert.equal(getMark(EMPTY_STORE, BOOK, H1), undefined);
	assert.deepEqual(starredIds(EMPTY_STORE, BOOK), []);
	assert.equal(handledCount(EMPTY_STORE, BOOK), 0);
	assert.equal(starredCount(EMPTY_STORE), 0);
});

test('toggleStar：收藏 → 取消 → 再收藏', () => {
	let s = toggleStar(EMPTY_STORE, BOOK, H1, 1000);
	assert.equal(isStarred(s, BOOK, H1), true);
	s = toggleStar(s, BOOK, H1, 2000);
	assert.equal(isStarred(s, BOOK, H1), false);
	s = toggleStar(s, BOOK, H1, 3000);
	assert.equal(isStarred(s, BOOK, H1), true);
	assert.equal(s[BOOK][H1].starredAt, 3000, '重新收藏应更新时间');
});

test('toggleStar 是纯函数，不改入参', () => {
	const before = { [BOOK]: { [H1]: { starredAt: 1 } } };
	const snapshot = JSON.stringify(before);
	const after = toggleStar(before, BOOK, H1, 999);
	assert.equal(JSON.stringify(before), snapshot, '入参被修改了');
	assert.notEqual(after, before);
});

test('切换一条不影响同书的其他条', () => {
	let s = toggleStar(EMPTY_STORE, BOOK, H1, 1);
	s = toggleStar(s, BOOK, H2, 2);
	const next = toggleStar(s, BOOK, H1, 3);
	assert.equal(isStarred(next, BOOK, H1), false);
	assert.equal(isStarred(next, BOOK, H2), true, '另一条被连带取消了');
	assert.equal(next[BOOK][H2].starredAt, 2);
});

test('切换一条不影响其他书', () => {
	let s = toggleStar(EMPTY_STORE, BOOK, H1, 1);
	s = toggleStar(s, 'other-book', H1, 2);
	const next = toggleStar(s, BOOK, H1, 3);
	assert.equal(isStarred(next, 'other-book', H1), true);
});

test('markHandled 与收藏互不覆盖', () => {
	let s = toggleStar(EMPTY_STORE, BOOK, H1, 1);
	s = markHandled(s, BOOK, H1, 2);
	assert.equal(isStarred(s, BOOK, H1), true);
	assert.equal(isHandled(s, BOOK, H1), true);
	assert.equal(s[BOOK][H1].starredAt, 1);
	assert.equal(s[BOOK][H1].handledAt, 2);
});

test('markHandled 重复调用不改变时间戳（避免无谓写盘）', () => {
	const s1 = markHandled(EMPTY_STORE, BOOK, H1, 100);
	const s2 = markHandled(s1, BOOK, H1, 200);
	assert.equal(s2, s1, '已处理过应返回同一引用');
	assert.equal(s2[BOOK][H1].handledAt, 100);
});

test('取消收藏但保留已处理标记', () => {
	let s = markHandled(EMPTY_STORE, BOOK, H1, 1);
	s = toggleStar(s, BOOK, H1, 2);
	s = toggleStar(s, BOOK, H1, 3);
	assert.equal(isStarred(s, BOOK, H1), false);
	assert.equal(isHandled(s, BOOK, H1), true, '已处理标记不该被取消收藏连带清掉');
});

test('两条标记都清空后不残留空分组', () => {
	let s = markHandled(EMPTY_STORE, BOOK, H1, 1);
	s = toggleStar(s, BOOK, H1, 2); // 加收藏
	s = toggleStar(s, BOOK, H1, 3); // 取消收藏，只剩 handledAt
	assert.ok(s[BOOK], '还有 handledAt，分组应保留');
	// 再造一条只有收藏的，取消它
	let t = toggleStar(EMPTY_STORE, BOOK, H2, 1);
	t = toggleStar(t, BOOK, H2, 2);
	assert.deepEqual(t, {}, `应完全清空，实际：${JSON.stringify(t)}`);
});

test('starredIds 按收藏时间倒序', () => {
	let s = toggleStar(EMPTY_STORE, BOOK, H1, 100);
	s = toggleStar(s, BOOK, H2, 200);
	assert.deepEqual(starredIds(s, BOOK), [H2, H1]);
});

test('handledCount 只数已处理的', () => {
	let s = toggleStar(EMPTY_STORE, BOOK, H1, 1);
	s = markHandled(s, BOOK, H1, 2);
	s = toggleStar(s, BOOK, H2, 3);
	assert.equal(handledCount(s, BOOK), 1);
});

test('starredCount 跨书统计', () => {
	let s = toggleStar(EMPTY_STORE, BOOK, H1, 1);
	s = toggleStar(s, 'b2', H1, 2);
	s = markHandled(s, 'b3', H1, 3);
	assert.equal(starredCount(s), 2, 'handled 不该计入收藏数');
});

/* ───────────── 脏数据容忍 ───────────── */

test('normalizeStore：非对象输入全部归一化为空', () => {
	for (const bad of [null, undefined, 42, 'str', [], true]) {
		assert.deepEqual(normalizeStore(bad), {});
	}
});

test('normalizeStore：丢弃脏字段但保留好数据', () => {
	const out = normalizeStore({
		[BOOK]: {
			[H1]: { starredAt: 123, handledAt: '不是数字' },
			[H2]: { starredAt: null },
			'': { starredAt: 1 },
		},
		'bad-book': null,
	});
	assert.equal(out[BOOK][H1].starredAt, 123);
	assert.equal(out[BOOK][H1].handledAt, undefined, '非数字时间戳应被丢弃');
	assert.equal(out[BOOK][H2], undefined, '空标记应整条丢弃');
	assert.equal(out[BOOK][''], undefined, '空 blockId 应丢弃');
	assert.equal(out['bad-book'], undefined);
});

test('normalizeStore：全脏输入产出空对象', () => {
	assert.deepEqual(normalizeStore({ b: { h: {} } }), {});
});

test('normalizeStore：NaN / Infinity 时间戳被拒', () => {
	const out = normalizeStore({ b: { h: { starredAt: Number.NaN } } });
	assert.deepEqual(out, {});
});

test('往返一致：normalize 后再 normalize 结果不变', () => {
	let s = toggleStar(EMPTY_STORE, BOOK, H1, 1);
	s = markHandled(s, BOOK, H1, 2);
	const once = normalizeStore(JSON.parse(JSON.stringify(s)));
	const twice = normalizeStore(once);
	assert.deepEqual(once, twice);
	assert.deepEqual(once, s);
});
