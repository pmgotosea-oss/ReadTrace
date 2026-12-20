/**
 * esbuild 打包配置。
 *
 * 产物只有三个文件：main.js / styles.css / manifest.json。
 * Obsidian 加载插件时读取它们，不走 node_modules。
 */

import { build, context } from 'esbuild';
import { copyFileSync, existsSync } from 'node:fs';

const production = process.argv[2] === 'production';
const watch = process.argv[2] === 'watch';

const options = {
	entryPoints: ['src/main.ts'],
	bundle: true,
	outfile: 'main.js',
	format: 'cjs',
	platform: 'browser',
	target: 'es2020',
	// Obsidian 由运行时提供，不能打进 bundle
	external: ['obsidian', 'electron', '@codemirror/*', '@lezer/*'],
	sourcemap: production ? false : 'inline',
	minify: production,
	treeShaking: true,
	logLevel: 'info',
};

/** 开发产物目录：直接软链/复制到 Obsidian 插件目录即可调试 */
const devOut = process.env.READTRACE_DEV_OUT;

function syncDev() {
	if (!devOut || !existsSync(devOut)) return;
	for (const f of ['main.js', 'styles.css', 'manifest.json']) {
		copyFileSync(f, `${devOut}/${f}`);
	}
	console.log(`已同步到 ${devOut}`);
}

if (watch) {
	const ctx = await context(options);
	await ctx.watch();
	console.log('watching…');
} else {
	await build(options);
	syncDev();
}
