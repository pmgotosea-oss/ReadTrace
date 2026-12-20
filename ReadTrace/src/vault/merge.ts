/**
 * 双文件模型的写入决策。
 *
 * 两层文件的语义完全不同，绝不可混用：
 *
 *   生成层  《三体.md》
 *     插件全权管理。整段重写，幂等。渲染结果与磁盘内容一致时不写盘。
 *     用户可以在这里加内容，但下一次同步会被覆盖 —— 这是设计意图，
 *     想写笔记请去用户层。
 *
 *   用户层  《三体 - 读书笔记.md》
 *     插件永不读写、绝不删除、绝不改名。
 *     首次生成层落盘时创建空壳，此后完全交给用户。
 *
 * 本模块是纯函数：不碰 Obsidian API，只做「该怎么写」的判断。
 * 真正的 I/O 在 vault/io.ts。
 */

import { MARKERS } from '../render/bookNote';
import { unquoteYamlString } from './frontmatter';

/** 写入动作 */
export type WriteAction =
	| { type: 'skip'; reason: 'unchanged' }
	| { type: 'create'; content: string }
	| {
			type: 'update';
			content: string;
			/**
			 * 磁盘内容在受管区域之外与渲染结果不同，说明用户往生成层里写了东西。
			 * 覆盖会丢掉这些内容，调用方应当先提示用户或改走 dry-run。
			 */
			userModified: boolean;
	  };

/**
 * 生成层写入决策。
 *
 * @param rendered  本次渲染结果
 * @param onDisk    磁盘上的当前内容，文件不存在传 null
 * @param hashOf    已落盘的渲染哈希（来自本地索引），用于快速短路
 * @param nextHash  本次渲染结果的哈希
 */
export function decideGeneratedWrite(
	rendered: string,
	onDisk: string | null,
	hashOf: string | undefined,
	nextHash: string,
): WriteAction {
	if (onDisk === null) return { type: 'create', content: rendered };

	// 快速路径：渲染结果与上次落盘完全一致，磁盘也没有被用户改过。
	// 这种情况下文件内容必然没变，直接跳过 —— 这是双同步引擎环境下的关键优化，
	// 每次同步省掉几百次无意义写盘。
	if (hashOf && hashOf === nextHash && !isUserModified(onDisk, rendered)) {
		return { type: 'skip', reason: 'unchanged' };
	}

	// 慢速路径：字节比对。索引可能过期（例如另一台设备改过文件），以磁盘为准。
	if (onDisk === rendered) return { type: 'skip', reason: 'unchanged' };

	return {
		type: 'update',
		content: rendered,
		userModified: isUserModified(onDisk, rendered),
	};
}

/**
 * 判断磁盘内容是否被用户改动过。
 *
 * 判定方式：剥掉生成层受管区域后比较。
 * 受管区域（头部元信息、划线、回收区）会随数据源变化，不能用来判断；
 * 区域之外的差异才算用户的手笔。
 *
 * frontmatter 不在受管区域内，因此用户往属性面板里加字段也会被识别出来 ——
 * 这是正确的：那些字段会被整段重写冲掉，必须让调用方知道。
 */
export function isUserModified(onDisk: string, rendered: string): boolean {
	if (onDisk === rendered) return false;
	return stripGeneratedRegions(onDisk).trim() !== stripGeneratedRegions(rendered).trim();
}

/**
 * 剥掉生成层受管区域，只留用户可能写的内容。
 *
 * 区域标记不成对时（文件被手动改坏），从 begin 到文件末尾全部视为受管，
 * 避免把半截划线当成用户内容。
 */
export function stripGeneratedRegions(content: string): string {
	const lines = content.replace(/\r\n?/g, '\n').split('\n');
	const out: string[] = [];
	let inside = false;

	for (const line of lines) {
		if (line === MARKERS.metaBegin || line === MARKERS.highlightsBegin || line === MARKERS.trashBegin) {
			inside = true;
			continue;
		}
		if (line === MARKERS.metaEnd || line === MARKERS.highlightsEnd || line === MARKERS.trashEnd) {
			inside = false;
			continue;
		}
		if (inside) continue;
		out.push(line);
	}

	return out.join('\n');
}

/**
 * 判断一段内容是否具备生成层特征。
 *
 * 用于重建索引时识别本插件生成的文件，以及防止误写用户文件。
 * 判定条件（同时满足）：
 * - frontmatter 含 type: weread-book
 * - frontmatter 含 weread_id
 * - 含划线区域标记
 */
export function looksGenerated(content: string): boolean {
	// frontmatter 必然在文件开头，限制扫描窗口避免全文正则
	const head = content.slice(0, 8192);
	const typeMatch = /^type:[ \t]*(.+)$/m.exec(head);
	if (!typeMatch) return false;
	if (unquoteYamlString(typeMatch[1]) !== 'weread-book') return false;
	if (!/^weread_id:[ \t]*\S/m.test(head)) return false;
	return content.includes(MARKERS.highlightsBegin);
}

/**
 * 用户层空壳模板。
 *
 * 只放一个标题和一句说明，不放任何 frontmatter ——
 * 用户的文件结构由用户决定，插件不预设字段。
 *
 * @param title         书名
 * @param generatedLink 生成层文件的 wikilink 目标（不含 `[[]]`，不含扩展名）
 */
export function renderUserNoteShell(title: string, generatedLink: string): string {
	return [
		`# ${title} · 读书笔记`,
		'',
		'> [!tip] 这是你的笔记区，插件不会读写这个文件。',
		`> 划线与想法由插件维护在 [[${generatedLink}]]，用 \`![[${generatedLink}]]\` 嵌入。`,
		'',
		'## 我的想法',
		'',
		'',
	].join('\n');
}

/**
 * 用户层写入决策。
 *
 * 规则极简：文件存在就永不触碰，不存在才创建空壳。
 * 没有任何更新路径 —— 这是本项目对用户数据最硬的承诺。
 */
export function decideUserNoteWrite(shell: string, onDisk: string | null): WriteAction {
	if (onDisk !== null) return { type: 'skip', reason: 'unchanged' };
	return { type: 'create', content: shell };
}
