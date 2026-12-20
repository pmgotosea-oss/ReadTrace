/**
 * 测试用 obsidian 模块替身。
 *
 * 只实现 vault 层真正用到的部分：normalizePath。
 * 类型（TFile / TFolder / Vault）在编译期被擦除，不需要运行时实现。
 */

export function normalizePath(path) {
	return (
		path
			.replace(/([\\/])+/g, '/')
			.replace(/(^\/+|\/+$)/g, '')
			.replace(/\u00A0|\u202F/g, ' ')
			.normalize('NFC') || '/'
	);
}

export class TFile {}
export class TFolder {}
export class Notice {
	static messages = [];
	constructor(message) {
		Notice.messages.push(message);
	}
}
export class Plugin {}
export class ItemView {}
export class WorkspaceLeaf {}
export class PluginSettingTab {}
export class Setting {}
export class SecretComponent {}
export class MarkdownView {}
export function setIcon() {}
export function requireApiVersion() {
	return true;
}
