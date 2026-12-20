/**
 * vault 层测试。
 *
 * 重点验证三件事：
 * 1. 双文件模型铁律 —— 用户层文件只要存在就永不触碰
 * 2. 幂等 —— 渲染结果与磁盘一致时不写盘
 * 3. frontmatter 合并 —— 插件只改自己管辖的键，用户的字段与注释原样保留
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
	splitFrontmatter,
	parseFrontmatter,
	fmGetString,
	fmGetNumber,
	fmGetList,
	mergeFrontmatter,
	joinFrontmatter,
	unquoteYamlString,
} from './.build/frontmatter.mjs';
import {
	decideGeneratedWrite,
	decideUserNoteWrite,
	isUserModified,
	looksGenerated,
	stripGeneratedRegions,
	renderUserNoteShell,
} from './.build/merge.mjs';
import {
	buildShelfBase,
	renderBaseFile,
	versionAtLeast,
	VIEW_MIN_VERSION,
} from './.build/base.mjs';
import { contentHash, shortHash, fingerprintHash } from './.build/hash.mjs';
import { isManagedKey, MANAGED_FRONTMATTER_KEYS } from './.build/schema.mjs';

/* ───────────── hash ───────────── */

test('哈希：确定性且跨调用一致', () => {
	assert.equal(contentHash('abc'), contentHash('abc'));
	assert.notEqual(contentHash('abc'), contentHash('abd'));
});

test('哈希：短哈希固定 8 位十六进制', () => {
	const h = shortHash('任意输入');
	assert.match(h, /^[0-9a-f]{8}$/);
});

test('哈希：内容指纹为 16 位，两路种子互不相关', () => {
	const h = contentHash('三体');
	assert.match(h, /^[0-9a-f]{16}$/);
	// 两路结果不同，说明不是同一算法跑两次
	assert.notEqual(h.slice(0, 8), h.slice(8, 16));
});

test('哈希：指纹拼装对 undefined/null 归一化为空串', () => {
	assert.equal(fingerprintHash(['a', undefined, 'b']), fingerprintHash(['a', null, 'b']));
	assert.notEqual(fingerprintHash(['a', 'b']), fingerprintHash(['ab']));
});

test('哈希：空字符串也能得到稳定结果', () => {
	assert.match(shortHash(''), /^[0-9a-f]{8}$/);
	assert.match(contentHash(''), /^[0-9a-f]{16}$/);
});

/* ───────────── frontmatter 解析 ───────────── */

test('frontmatter：拆出 YAML 与正文', () => {
	const { yaml, body } = splitFrontmatter('---\ntype: weread-book\n---\n# 标题\n\n正文');
	assert.equal(yaml, 'type: weread-book');
	assert.equal(body, '# 标题\n\n正文');
});

test('frontmatter：文件开头不是 --- 时视为无 frontmatter', () => {
	const content = '前言\n---\ntype: x\n---\n';
	const { yaml, body } = splitFrontmatter(content);
	assert.equal(yaml, null);
	assert.equal(body, content);
});

test('frontmatter：没有闭合分隔线时不误吞正文', () => {
	const content = '---\ntype: x\n正文还在这里\n';
	const { yaml, body } = splitFrontmatter(content);
	assert.equal(yaml, null);
	assert.equal(body, content);
});

test('frontmatter：空 frontmatter', () => {
	const { yaml, body } = splitFrontmatter('---\n---\n正文');
	assert.equal(yaml, '');
	assert.equal(body, '正文');
});

test('frontmatter：带 BOM 的文件仍能识别', () => {
	const { yaml } = splitFrontmatter('\uFEFF---\ntype: weread-book\n---\n正文');
	assert.equal(yaml, 'type: weread-book');
});

test('frontmatter：读取字符串值并去掉引号', () => {
	const fm = parseFrontmatter('title: "三体"\nauthor: 刘慈欣\n');
	assert.equal(fmGetString(fm, 'title'), '三体');
	assert.equal(fmGetString(fm, 'author'), '刘慈欣');
	assert.equal(fmGetString(fm, 'missing'), undefined);
});

test('frontmatter：YAML 转义被正确还原', () => {
	assert.equal(unquoteYamlString('"含\\"引号\\"的标题"'), '含"引号"的标题');
	assert.equal(unquoteYamlString('"反斜杠 \\\\ 保留"'), '反斜杠 \\ 保留');
	assert.equal(unquoteYamlString("'单引号 '' 转义'"), "单引号 ' 转义");
});

test('frontmatter：读取数值', () => {
	const fm = parseFrontmatter('progress: 45\nratio: "0.5"\nbad: abc\n');
	assert.equal(fmGetNumber(fm, 'progress'), 45);
	assert.equal(fmGetNumber(fm, 'ratio'), 0.5);
	assert.equal(fmGetNumber(fm, 'bad'), undefined);
});

test('frontmatter：读取行内数组，跳过引号内的逗号', () => {
	const fm = parseFrontmatter('shelves: ["科幻, 精选", "历史"]\nempty: []\n');
	assert.deepEqual(fmGetList(fm, 'shelves'), ['科幻, 精选', '历史']);
	assert.deepEqual(fmGetList(fm, 'empty'), []);
});

test('frontmatter：缩进的嵌套键不算顶层键', () => {
	const fm = parseFrontmatter('top: 1\n  nested: 2\n');
	assert.equal(fmGetString(fm, 'top'), '1');
	assert.equal(fmGetString(fm, 'nested'), undefined);
});

test('frontmatter：同名键后出现者覆盖', () => {
	const fm = parseFrontmatter('a: 1\na: 2\n');
	assert.equal(fmGetString(fm, 'a'), '2');
});

/* ───────────── frontmatter 合并 ───────────── */

test('合并：只替换管辖键，其余原样保留', () => {
	const fm = parseFrontmatter('type: weread-book\ntitle: 旧标题\nmy_rating: 5\n');
	const out = mergeFrontmatter(fm, { title: '"新标题"' });
	assert.equal(out, 'type: weread-book\ntitle: "新标题"\nmy_rating: 5');
});

test('合并：用户的注释与空行原样保留', () => {
	const fm = parseFrontmatter('# 我的备注\ntitle: 旧\n\n# 另一段备注\nmy_tag: x\n');
	const out = mergeFrontmatter(fm, { title: '"新"' });
	assert.equal(out, '# 我的备注\ntitle: "新"\n\n# 另一段备注\nmy_tag: x');
});

test('合并：不存在的键追加到末尾，且顺序按声明顺序', () => {
	const fm = parseFrontmatter('type: weread-book\n');
	const out = mergeFrontmatter(fm, { title: '"三体"', author: '"刘慈欣"' });
	assert.equal(out, 'type: weread-book\ntitle: "三体"\nauthor: "刘慈欣"');
});

test('合并：值为 null 表示删除该键', () => {
	const fm = parseFrontmatter('type: weread-book\ncover: "x.jpg"\ntitle: 三体\n');
	const out = mergeFrontmatter(fm, { cover: null });
	assert.equal(out, 'type: weread-book\ntitle: 三体');
});

test('合并：删除不存在的键是空操作', () => {
	const fm = parseFrontmatter('type: weread-book\n');
	assert.equal(mergeFrontmatter(fm, { cover: null }), 'type: weread-book');
});

test('合并：无 frontmatter 时直接生成', () => {
	assert.equal(mergeFrontmatter(null, { type: 'weread-book', title: '"三体"' }), 'type: weread-book\ntitle: "三体"');
});

test('合并：确定性 —— 相同输入相同输出', () => {
	const fm = parseFrontmatter('a: 1\nb: 2\n');
	const managed = { b: '3', c: '4' };
	assert.equal(mergeFrontmatter(fm, managed), mergeFrontmatter(fm, managed));
});

test('合并：用户字段永不被覆盖', () => {
	const fm = parseFrontmatter('my_note: 重要\nstarred: true\ntags: [a, b]\n');
	const out = mergeFrontmatter(fm, { title: '"新"', progress: '45' });
	assert.ok(out.includes('my_note: 重要'));
	assert.ok(out.includes('starred: true'));
	assert.ok(out.includes('tags: [a, b]'));
});

test('拼装：frontmatter 与正文重新组合', () => {
	const joined = joinFrontmatter('type: weread-book', '\n# 标题\n');
	assert.equal(joined, '---\ntype: weread-book\n---\n# 标题\n');
});

test('拼装：空 YAML 时只返回正文', () => {
	assert.equal(joinFrontmatter('', '\n正文'), '正文');
});

test('schema：管辖键判定', () => {
	assert.ok(isManagedKey('weread_id'));
	assert.ok(isManagedKey('progress'));
	assert.ok(!isManagedKey('my_rating'));
	assert.ok(!isManagedKey('tags'));
	// 关键：type 属于管辖键，插件靠它识别生成层
	assert.ok(MANAGED_FRONTMATTER_KEYS.includes('type'));
});

/* ───────────── 双文件模型 ───────────── */

test('生成层：文件不存在 → create', () => {
	const a = decideGeneratedWrite('内容', null, undefined, 'h1');
	assert.equal(a.type, 'create');
	assert.equal(a.content, '内容');
});

test('生成层：内容完全一致 → skip', () => {
	const a = decideGeneratedWrite('内容', '内容', 'h1', 'h1');
	assert.equal(a.type, 'skip');
	assert.equal(a.reason, 'unchanged');
});

test('生成层：哈希未变且未被用户改动 → skip（快路径）', () => {
	const a = decideGeneratedWrite('内容', '内容', 'h1', 'h1');
	assert.equal(a.type, 'skip');
});

test('生成层：内容变化 → update', () => {
	const a = decideGeneratedWrite('新内容', '旧内容', 'h1', 'h2');
	assert.equal(a.type, 'update');
	assert.equal(a.content, '新内容');
});

test('生成层：索引哈希过期但磁盘与渲染一致 → skip（以磁盘为准）', () => {
	const a = decideGeneratedWrite('内容', '内容', 'h-stale', 'h-new');
	assert.equal(a.type, 'skip');
});

test('生成层：用户在受管区域外加了内容 → update 且标记 userModified', () => {
	const rendered = '---\ntype: weread-book\n---\n# 三体\n\n<!-- weread:highlights:begin -->\n划线\n<!-- weread:highlights:end -->\n';
	const onDisk = rendered + '\n## 我的补充\n这段会被覆盖\n';
	const a = decideGeneratedWrite(rendered, onDisk, 'h1', 'h1');
	assert.equal(a.type, 'update');
	assert.equal(a.userModified, true);
});

test('生成层：差异只在受管区域内 → 不算用户改动', () => {
	const rendered =
		'---\ntype: weread-book\n---\n# 三体\n\n<!-- weread:highlights:begin -->\n新划线\n<!-- weread:highlights:end -->\n';
	const onDisk =
		'---\ntype: weread-book\n---\n# 三体\n\n<!-- weread:highlights:begin -->\n旧划线\n<!-- weread:highlights:end -->\n';
	assert.equal(isUserModified(onDisk, rendered), false);
});

test('生成层：用户往 frontmatter 加字段算改动（会被整段重写冲掉）', () => {
	const rendered = '---\ntype: weread-book\nweread_id: "1"\n---\n# 三体\n';
	const onDisk = '---\ntype: weread-book\nweread_id: "1"\nmy_rating: 5\n---\n# 三体\n';
	assert.equal(isUserModified(onDisk, rendered), true);
});

test('生成层：剥离受管区域后内容一致 → 不算改动', () => {
	const body = '---\ntype: weread-book\n---\n# 三体\n';
	const a = body + '<!-- weread:meta:begin -->\n元信息 A\n<!-- weread:meta:end -->\n';
	const b = body + '<!-- weread:meta:begin -->\n元信息 B\n<!-- weread:meta:end -->\n';
	assert.equal(isUserModified(a, b), false);
	assert.equal(stripGeneratedRegions(a).trim(), stripGeneratedRegions(b).trim());
});

test('生成层：区域标记未闭合时不把半截划线当用户内容', () => {
	const broken = '---\ntype: weread-book\n---\n# 三体\n<!-- weread:highlights:begin -->\n未闭合的划线\n';
	const stripped = stripGeneratedRegions(broken);
	assert.ok(!stripped.includes('未闭合的划线'));
});

test('生成层：识别生成层文件', () => {
	const content =
		'---\ntype: weread-book\nweread_id: "3300045871"\n---\n# 三体\n\n<!-- weread:highlights:begin -->\n<!-- weread:highlights:end -->\n';
	assert.equal(looksGenerated(content), true);
});

test('生成层：不误认普通笔记', () => {
	assert.equal(looksGenerated('---\ntype: note\n---\n# 我的笔记'), false);
	assert.equal(looksGenerated('# 无 frontmatter 的笔记'), false);
	// 有 type 但缺 weread_id
	assert.equal(looksGenerated('---\ntype: weread-book\n---\n# 三体'), false);
	// 有 type 与 weread_id 但无区域标记（不是本插件生成的）
	assert.equal(looksGenerated('---\ntype: weread-book\nweread_id: "1"\n---\n# 三体'), false);
});

test('用户层：文件不存在 → create', () => {
	const a = decideUserNoteWrite('空壳', null);
	assert.equal(a.type, 'create');
});

test('用户层：文件已存在 → 永不触碰（哪怕内容完全不同）', () => {
	const a = decideUserNoteWrite('空壳', '用户写了三万字笔记');
	assert.equal(a.type, 'skip');
});

test('用户层：空壳模板含标题与说明，不含 frontmatter', () => {
	const shell = renderUserNoteShell('三体', '三体');
	assert.ok(shell.startsWith('# 三体 · 读书笔记'));
	assert.ok(shell.includes('[[三体]]'));
	assert.ok(!shell.includes('---'));
});

test('用户层：空壳模板确定性', () => {
	assert.equal(renderUserNoteShell('三体', '三体'), renderUserNoteShell('三体', '三体'));
});

/* ───────────── Bases 生成 ───────────── */

test('Base：版本比较', () => {
	assert.equal(versionAtLeast('1.15.1', '1.14.0'), true);
	assert.equal(versionAtLeast('1.9.0', '1.10.0'), false);
	assert.equal(versionAtLeast('1.12.0', '1.12.0'), true);
	assert.equal(versionAtLeast('1.12', '1.12.0'), true);
	assert.equal(versionAtLeast('2.0.0', '1.99.99'), true);
});

test('Base：书架文件含核心筛选与公式', () => {
	const base = buildShelfBase({ folder: '微信读书', appVersion: '1.15.1' });
	assert.ok(base.includes('type == "weread-book"'));
	assert.ok(base.includes('file.hasProperty("weread_id")'));
	assert.ok(base.includes('file.inFolder("微信读书")'));
	assert.ok(base.includes('formulas:'));
	assert.ok(base.includes('progress_bar:'));
	assert.ok(base.includes('views:'));
});

test('Base：目录为空时不写 inFolder 条件', () => {
	const base = buildShelfBase({ folder: '', appVersion: '1.15.1' });
	assert.ok(!base.includes('inFolder'));
});

test('Base：卡片视图键名与 1.15.1 实现一致', () => {
	const base = buildShelfBase({ folder: '微信读书', appVersion: '1.15.1' });
	assert.ok(base.includes('type: cards'));
	assert.ok(base.includes('image: cover'));
	assert.ok(base.includes('imageAspectRatio: 1.5'));
	assert.ok(base.includes('cardSize: 200'));
	// cover 是默认值，不写 imageFit 键
	assert.ok(!base.includes('imageFit'));
});

test('Base：密度档位影响卡片尺寸', () => {
	const compact = buildShelfBase({ folder: 'x', appVersion: '1.15.1', density: 'compact' });
	assert.ok(compact.includes('cardSize: 160'));
});

test('Base：低版本自动降级掉 list 与 kanban', () => {
	const old = buildShelfBase({ folder: 'x', appVersion: '1.9.0' });
	assert.ok(!old.includes('type: list'));
	assert.ok(!old.includes('type: kanban'));

	const mid = buildShelfBase({ folder: 'x', appVersion: '1.10.0' });
	assert.ok(mid.includes('type: list'));
	assert.ok(!mid.includes('type: kanban'));

	const now = buildShelfBase({ folder: 'x', appVersion: '1.15.1' });
	assert.ok(now.includes('type: kanban'));
});

test('Base：kanban 显式关闭时不生成', () => {
	const base = buildShelfBase({ folder: 'x', appVersion: '1.15.1', includeKanban: false });
	assert.ok(!base.includes('type: kanban'));
});

test('Base：看板按阅读推进方向定序', () => {
	const base = buildShelfBase({ folder: 'x', appVersion: '1.15.1' });
	const kanbanPart = base.slice(base.indexOf('type: kanban'));
	assert.ok(kanbanPart.includes('groupOrder:'));
	assert.ok(kanbanPart.includes('- 未读'));
	assert.ok(kanbanPart.includes('- 在读'));
	assert.ok(kanbanPart.includes('- 读完'));
	// 未读必须在在读之前
	assert.ok(kanbanPart.indexOf('- 未读') < kanbanPart.indexOf('- 在读'));
});

test('Base：排序方向只用 ASC/DESC', () => {
	const base = buildShelfBase({ folder: 'x', appVersion: '1.15.1' });
	const dirs = [...base.matchAll(/direction: (\S+)/g)].map((m) => m[1]);
	assert.ok(dirs.length > 0);
	for (const d of dirs) assert.ok(d === 'ASC' || d === 'DESC', `非法 direction: ${d}`);
});

test('Base：属性 ID 含点号时加引号', () => {
	const base = buildShelfBase({ folder: 'x', appVersion: '1.15.1' });
	assert.ok(base.includes('"file.name":'));
	assert.ok(base.includes('"formula.progress_bar":'));
	assert.ok(base.includes('- "file.name"'));
});

test('Base：输出确定性', () => {
	const a = buildShelfBase({ folder: 'x', appVersion: '1.15.1' });
	const b = buildShelfBase({ folder: 'x', appVersion: '1.15.1' });
	assert.equal(a, b);
});

test('Base：末尾恰好一个换行', () => {
	const base = buildShelfBase({ folder: 'x', appVersion: '1.15.1' });
	assert.ok(base.endsWith('\n'));
	assert.ok(!base.endsWith('\n\n'));
});

test('Base：不含未实现的函数', () => {
	const base = buildShelfBase({ folder: 'x', appVersion: '1.15.1' });
	// .length 与 .padStart 在 1.15.1 中不存在，用了会导致公式报错
	assert.ok(!base.includes('.length'));
	assert.ok(!base.includes('.padStart'));
});

test('Base：公式不含会因属性缺失而报错的写法', () => {
	const base = buildShelfBase({ folder: 'x', appVersion: '1.15.1' });
	// 每个会读属性的公式都必须被 if 包裹
	for (const line of base.split('\n')) {
		if (!line.trim().startsWith('progress_bar:') && !line.trim().startsWith('total_notes:')
			&& !line.trim().startsWith('read_hours:') && !line.trim().startsWith('open_reader:')) continue;
		assert.ok(line.includes('if('), `公式缺 if 保护: ${line.trim().slice(0, 40)}`);
	}
});

test('Base：极简 spec 也能渲染', () => {
	const out = renderBaseFile({
		filters: 'status == "在读"',
		views: [{ type: 'table', name: '在读' }],
	});
	assert.ok(out.includes('filters:'));
	// 筛选语句用 YAML 单引号包裹，内部双引号不转义
	assert.ok(out.includes(`- 'status == "在读"'`));
	assert.ok(out.includes('- type: table'));
	assert.ok(out.includes('name: 在读'));
});

test('Base：筛选语句内的双引号不被转义', () => {
	const base = buildShelfBase({ folder: 'x', appVersion: '1.15.1' });
	assert.ok(!base.includes('\\"'), '不应出现转义双引号');
	assert.ok(base.includes(`'type == "weread-book"'`));
	assert.ok(base.includes(`'status == "在读"'`));
});

test('Base：or/not 组合筛选可渲染', () => {
	const out = renderBaseFile({
		filters: {
			or: ['status == "在读"', { not: ['file.hasTag("archive")'] }],
		},
		views: [{ type: 'table', name: 'v' }],
	});
	assert.ok(out.includes('or:'));
	assert.ok(out.includes('not:'));
});

test('Base：视图名含特殊字符时加引号', () => {
	const out = renderBaseFile({ filters: 'a == "b"', views: [{ type: 'table', name: '含: 冒号' }] });
	assert.ok(out.includes('name: "含: 冒号"'));
});

test('Base：视图最低版本表与官方文档一致', () => {
	assert.equal(VIEW_MIN_VERSION.table, '1.9.0');
	assert.equal(VIEW_MIN_VERSION.cards, '1.9.0');
	assert.equal(VIEW_MIN_VERSION.list, '1.10.0');
	assert.equal(VIEW_MIN_VERSION.kanban, '1.14.0');
});
