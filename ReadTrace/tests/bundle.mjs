/**
 * 测试用打包脚本：把无 Obsidian 依赖的模块打成一个 ESM 文件供 node --test 使用。
 * 渲染层与 vault 纯逻辑层刻意不 import obsidian，因此可在 Node 里直接测。
 *
 * io.ts 与 source/demo.ts 依赖 obsidian 的 normalizePath，
 * 这里用 alias 指向测试替身，其余 API 在编译期被擦除。
 */
import { build } from 'esbuild';
import { mkdirSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const root = dirname(dirname(fileURLToPath(import.meta.url)));

mkdirSync('tests/.build', { recursive: true });

const entries = {
	render: 'src/render/bookNote.ts',
	blockId: 'src/render/blockId.ts',
	escape: 'src/render/escape.ts',
	refs: 'src/render/refs.ts',
	card: 'src/render/card.ts',
	model: 'src/render/model.ts',
	hash: 'src/util/hash.ts',
	category: 'src/util/category.ts',
	settings: 'src/settings.ts',
	frontmatter: 'src/vault/frontmatter.ts',
	schema: 'src/vault/schema.ts',
	merge: 'src/vault/merge.ts',
	marks: 'src/vault/marks.ts',
	base: 'src/vault/baseFile.ts',
	io: 'src/vault/io.ts',
	demo: 'src/source/demo.ts',
	exportSchema: 'src/source/exportSchema.ts',
	fileSource: 'src/source/fileSource.ts',
	shelfLayout: 'src/view/shelfLayout.ts',
	highlightPanel: 'tests/highlightPanel.entry.ts',
};

// 只打包已存在的入口：新增模块时在此登记，缺失文件会立刻失败而不是静默跳过
const missing = Object.entries(entries).filter(([, entry]) => !existsSync(entry));
if (missing.length) {
	console.error('测试打包缺少入口文件：\n' + missing.map(([n, e]) => `  ${n}: ${e}`).join('\n'));
	process.exit(1);
}

for (const [name, entry] of Object.entries(entries)) {
	await build({
		entryPoints: [entry],
		outfile: `tests/.build/${name}.mjs`,
		bundle: true,
		format: 'esm',
		platform: 'node',
		target: 'node20',
		// 用替身顶替真实的 obsidian 模块
		alias: { obsidian: resolve(root, 'tests/stubs/obsidian.mjs') },
		logLevel: 'error',
	});
}

console.log('test bundle ready:', Object.keys(entries).join(', '));
