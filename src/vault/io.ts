/**
 * vault 写入层。
 *
 * 唯一真正碰 Obsidian 文件 API 的模块。所有写入都遵守三条铁律：
 * 1. 幂等 —— 渲染结果与磁盘内容一致时不写盘（双同步引擎环境下的必需项）
 * 2. 隔离 —— 用户层文件只创建、不修改、不删除
 * 3. 可预览 —— 支持 dry-run，只报告将要发生的变更，不落盘
 */

import { normalizePath, TFile, TFolder, type Vault } from 'obsidian';
import { contentHash } from '../util/hash';
import { decideGeneratedWrite, decideUserNoteWrite, renderUserNoteShell } from './merge';

export interface WriteResult {
	path: string;
	action: 'created' | 'updated' | 'skipped' | 'would-create' | 'would-update';
	/** 生成层被用户改动过，覆盖会丢内容 */
	userModified?: boolean;
}

export interface BookWriteInput {
	/** 生成层文件路径（vault 内相对路径，含扩展名） */
	generatedPath: string;
	/** 用户层文件路径 */
	userNotePath: string;
	/** 生成层渲染结果 */
	rendered: string;
	/** 用户层空壳内容 */
	shell: string;
	/** 本地索引中记录的渲染哈希，用于快路径判定 */
	knownHash?: string;
	/** 为 true 时完全不碰用户层文件（设置项关闭了「创建读书笔记空壳」） */
	skipUserNote?: boolean;
}

/** 确保目录存在。已存在或路径为空时静默返回。 */
export async function ensureFolder(vault: Vault, folderPath: string): Promise<void> {
	const p = normalizePath(folderPath);
	if (!p || p === '/' || p === '.') return;
	if (vault.getFolderByPath(p)) return;

	// 逐级创建：Obsidian 的 createFolder 不保证递归
	const parts = p.split('/');
	let current = '';
	for (const part of parts) {
		current = current ? `${current}/${part}` : part;
		if (!vault.getFolderByPath(current)) {
			try {
				await vault.createFolder(current);
			} catch (e) {
				// 并发创建时会抛错，忽略即可
				if (!vault.getFolderByPath(current)) throw e;
			}
		}
	}
}

/** 读文件内容，不存在返回 null */
export async function readIfExists(vault: Vault, path: string): Promise<string | null> {
	const file = vault.getFileByPath(normalizePath(path));
	if (!file) return null;
	return vault.read(file);
}

/** 计算渲染结果的哈希 */
export function hashOf(rendered: string): string {
	return contentHash(rendered);
}

/**
 * 写入单本书的双文件。
 *
 * @returns 两个文件的写入结果。生成层在前，用户层在后。
 */
export async function writeBook(
	vault: Vault,
	input: BookWriteInput,
	dryRun = false,
): Promise<{ generated: WriteResult; userNote: WriteResult; hash: string }> {
	const gPath = normalizePath(input.generatedPath);
	const uPath = normalizePath(input.userNotePath);
	const nextHash = hashOf(input.rendered);

	// ── 生成层 ──
	const gExisting = await readIfExists(vault, gPath);
	const gDecision = decideGeneratedWrite(input.rendered, gExisting, input.knownHash, nextHash);

	let generated: WriteResult;
	if (gDecision.type === 'skip') {
		generated = { path: gPath, action: 'skipped' };
	} else if (dryRun) {
		generated = {
			path: gPath,
			action: gDecision.type === 'create' ? 'would-create' : 'would-update',
			userModified: gDecision.type === 'update' ? gDecision.userModified : undefined,
		};
	} else {
		const file = vault.getFileByPath(gPath);
		if (file) {
			await vault.modify(file, gDecision.content);
			generated = { path: gPath, action: 'updated' };
		} else {
			await vault.create(gPath, gDecision.content);
			generated = { path: gPath, action: 'created' };
		}
		generated.userModified = gDecision.type === 'update' ? gDecision.userModified : undefined;
	}

	// ── 用户层：文件存在就永不触碰 ──
	// createUserNotes 关闭时完全跳过，不能拿生成层路径顶替 ——
	// 否则「不创建笔记」的语义会退化成「往生成层里塞一个空壳」。
	if (input.skipUserNote) {
		return { generated, userNote: { path: uPath, action: 'skipped' }, hash: nextHash };
	}

	const uExisting = await readIfExists(vault, uPath);
	const uDecision = decideUserNoteWrite(input.shell, uExisting);

	let userNote: WriteResult;
	if (uDecision.type === 'skip') {
		userNote = { path: uPath, action: 'skipped' };
	} else if (dryRun) {
		userNote = { path: uPath, action: 'would-create' };
	} else {
		// create 可能与外部写入竞争（另一台设备同步过来），失败时按已存在处理
		try {
			await vault.create(uPath, uDecision.content);
			userNote = { path: uPath, action: 'created' };
		} catch (e) {
			if (vault.getFileByPath(uPath)) {
				userNote = { path: uPath, action: 'skipped' };
			} else {
				throw e;
			}
		}
	}

	return { generated, userNote, hash: nextHash };
}

/** 写入（或更新）一个文本文件，内容相同则跳过 */
export async function writeTextIfChanged(
	vault: Vault,
	path: string,
	content: string,
	dryRun = false,
): Promise<WriteResult> {
	const p = normalizePath(path);
	const existing = await readIfExists(vault, p);

	if (existing === content) return { path: p, action: 'skipped' };
	if (dryRun) return { path: p, action: existing === null ? 'would-create' : 'would-update' };

	const file = vault.getFileByPath(p);
	if (file) {
		await vault.modify(file, content);
		return { path: p, action: 'updated' };
	}
	await vault.create(p, content);
	return { path: p, action: 'created' };
}

/** 文件夹是否存在 */
export function folderExists(vault: Vault, path: string): boolean {
	return vault.getFolderByPath(normalizePath(path)) instanceof TFolder;
}

/** 文件是否存在 */
export function fileExists(vault: Vault, path: string): boolean {
	return vault.getFileByPath(normalizePath(path)) instanceof TFile;
}

/** 生成用户层空壳内容 */
export function buildUserNoteShell(title: string, generatedBaseName: string): string {
	return renderUserNoteShell(title, generatedBaseName);
}
