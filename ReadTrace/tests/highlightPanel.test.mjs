import test from 'node:test';
import assert from 'node:assert/strict';
import { HighlightPanelView, MarkdownView, Notice } from './.build/highlightPanel.mjs';

function markdown(text = '前文后文', start = 2, end = start, mode = 'source') {
	const state = { text, start, end, focused: false };
	const view = new MarkdownView();
	view.leaf = { view };
	view.getMode = () => mode;
	view.editor = {
		getCursor: () => ({ line: 0, ch: state.end }),
		getLine: () => state.text,
		replaceSelection: value => {
			state.text = state.text.slice(0, state.start) + value + state.text.slice(state.end);
			state.start += value.length;
			state.end = state.start;
		},
		focus: () => { state.focused = true; },
	};
	return { view, state };
}

function panelWith(workspace) {
	const panel = Object.create(HighlightPanelView.prototype);
	panel.app = { workspace };
	Notice.messages.length = 0;
	return panel;
}

test('侧边栏获得焦点后，摘录仍插入刚才的笔记光标处并返回编辑器', async () => {
	const note = markdown();
	const workspace = {
		// 复现用户场景：当前视图已经是右侧的划线面板，不是 Markdown。
		getActiveViewOfType: () => null,
		getMostRecentLeaf: () => note.view.leaf,
		setActiveLeaf: (leaf, options) => {
			assert.equal(leaf, note.view.leaf);
			assert.deepEqual(options, { focus: true });
		},
	};
	assert.equal(await panelWith(workspace).insertAtCursor('> 摘录'), true);
	assert.equal(note.state.text, '前文\n\n> 摘录\n\n后文');
	assert.equal(note.state.focused, true);
	assert.deepEqual(Notice.messages, ['已插入']);
});

test('保留原有选区：摘录替换选中文字，不追加到文件末尾', async () => {
	const note = markdown('前文选中后文', 2, 4);
	const workspace = {
		getActiveViewOfType: () => null,
		getMostRecentLeaf: () => note.view.leaf,
		setActiveLeaf: () => {},
	};
	assert.equal(await panelWith(workspace).insertAtCursor('> 摘录'), true);
	assert.equal(note.state.text, '前文\n\n> 摘录\n\n后文');
});

test('当前 Markdown 优先，不把内容写入另一个分栏里的笔记', async () => {
	const current = markdown('当前', 2);
	const other = markdown('另一个', 3);
	const workspace = {
		getActiveViewOfType: () => current.view,
		getMostRecentLeaf: () => other.view.leaf,
		setActiveLeaf: leaf => assert.equal(leaf, current.view.leaf),
	};
	assert.equal(await panelWith(workspace).insertAtCursor('> 摘录'), true);
	assert.equal(current.state.text, '当前\n\n> 摘录');
	assert.equal(other.state.text, '另一个');
});

test('最近主页面是书架时，不擅自寻找其他已打开的笔记', async () => {
	const workspace = {
		getActiveViewOfType: () => null,
		getMostRecentLeaf: () => ({ view: { getViewType: () => 'weread-traces-shelf' } }),
		setActiveLeaf: () => assert.fail('不应切换页面'),
	};
	assert.equal(await panelWith(workspace).insertAtCursor('> 摘录'), false);
	assert.deepEqual(Notice.messages, ['请先打开一个 Markdown 笔记']);
});

test('笔记关闭后没有主页面时，提示而不使用失效的编辑器', async () => {
	const workspace = {
		getActiveViewOfType: () => null,
		getMostRecentLeaf: () => null,
		setActiveLeaf: () => assert.fail('不应切换页面'),
	};
	assert.equal(await panelWith(workspace).insertAtCursor('> 摘录'), false);
	assert.deepEqual(Notice.messages, ['请先打开一个 Markdown 笔记']);
});

test('目标处于阅读模式时，不向不可见的编辑缓冲区插入', async () => {
	const note = markdown('原文', 2, 2, 'preview');
	const workspace = {
		getActiveViewOfType: () => null,
		getMostRecentLeaf: () => note.view.leaf,
		setActiveLeaf: () => assert.fail('不应切换页面'),
	};
	assert.equal(await panelWith(workspace).insertAtCursor('> 摘录'), false);
	assert.equal(note.state.text, '原文');
	assert.deepEqual(Notice.messages, ['请先将目标 Markdown 笔记切换到编辑模式']);
});
