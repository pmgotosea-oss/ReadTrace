/**
 * 设置页。
 *
 * 插件不持有任何凭据、不发网络请求 —— 数据从库内的一个 JSON 文件读，
 * 文件由外部写入。因此这里没有密钥输入框，只有「数据来源」与「数据文件路径」。
 */

import { App, Notice, PluginSettingTab, Setting } from 'obsidian';
import type ReadTracePlugin from './main';
import type { DataSourceKind } from './settings';

export class ReadTraceSettingTab extends PluginSettingTab {
	private plugin: ReadTracePlugin;

	constructor(app: App, plugin: ReadTracePlugin) {
		super(app, plugin);
		this.plugin = plugin;
	}

	/**
	 * 命令式渲染。
	 *
	 * Obsidian 1.13.0 起推荐用 getSettingDefinitions() 声明式定义，
	 * 但那会抬高最低版本要求。display() 在当前版本仍可用且兼容更广，
	 * 这里保留它以支持 1.9.0+ 的用户。
	 */
	display(): void {
		const { containerEl, plugin } = this;
		const s = plugin.settings;
		containerEl.empty();

		// ── 数据来源 ──
		new Setting(containerEl).setName('数据来源').setHeading();

		new Setting(containerEl)
			.setName('数据来源')
			.setDesc('插件不直接连接微信读书，只读库内的一个 JSON 数据文件。')
			.addDropdown((d) =>
				d
					.addOption('demo', '演示数据（内置样例）')
					.addOption('file', '数据文件')
					.addOption('none', '未配置')
					.setValue(s.dataSource)
					.onChange(async (v) => {
						s.dataSource = v as DataSourceKind;
						await plugin.saveSettings();
						plugin.refreshDataSource();
						await plugin.refreshShelfView();
						this.display();
					}),
			);

		if (s.dataSource === 'file') {
			new Setting(containerEl)
				.setName('数据文件路径')
				.setDesc(
					'JSON 数据文件在库内的相对路径。' +
						'文件内容更新后，插件下次读取即生效，无需重启。' +
						'格式说明见 src/source/exportSchema.ts。',
				)
				.addText((t) =>
					t
						.setPlaceholder('微信读书/weread-export.json')
						.setValue(s.exportFilePath)
						.onChange(async (v) => {
							const next = v.trim() || '微信读书/weread-export.json';
							if (next === s.exportFilePath) return;
							s.exportFilePath = next;
							await plugin.saveSettings();
							plugin.refreshDataSource();
						}),
				);

			new Setting(containerEl)
				.setName('检查数据文件')
				.setDesc('验证文件是否存在、格式是否可识别，并显示其中的警告。')
				.addButton((b) =>
					b.setButtonText('检查').onClick(async () => {
						await this.checkExportFile();
					}),
				);

			void this.renderWarnings(containerEl);
		}

		if (s.dataSource === 'none') {
			new Setting(containerEl)
				.setName('尚未配置')
				.setDesc('书架与笔记生成都不可用。请选择「演示数据」验证流程，或准备好数据文件后选择「数据文件」。');
		}

		// ── 文件位置 ──
		new Setting(containerEl).setName('文件位置').setHeading();

		new Setting(containerEl)
			.setName('书籍笔记目录')
			.setDesc('生成层笔记存放的目录。书架视图只扫描这个目录。')
			.addText((t) =>
				t
					.setPlaceholder('微信读书')
					.setValue(s.booksFolder)
					.onChange(async (v) => {
						s.booksFolder = v.trim() || '微信读书';
						await plugin.saveSettings();
					}),
			);

		new Setting(containerEl)
			.setName('书架文件')
			.setDesc('生成的 .base 文件路径。需要 Obsidian 1.9.0 以上才能打开。')
			.addText((t) =>
				t
					.setPlaceholder('微信读书/书架.base')
					.setValue(s.baseFilePath)
					.onChange(async (v) => {
						s.baseFilePath = v.trim() || '微信读书/书架.base';
						await plugin.saveSettings();
					}),
			);

		new Setting(containerEl)
			.setName('永久笔记目录')
			.setDesc('划线面板「提升为永久笔记」时新建文件的目录。已存在的同名文件只会被追加序号，绝不覆盖。')
			.addText((t) =>
				t
					.setPlaceholder('划线卡片')
					.setValue(s.cardsFolder)
					.onChange(async (v) => {
						s.cardsFolder = v.trim() || '划线卡片';
						await plugin.saveSettings();
					}),
			);

		new Setting(containerEl)
			.setName('创建读书笔记空壳')
			.setDesc('为每本书创建一个《书名 - 读书笔记.md》。插件永不修改该文件。')
			.addToggle((t) =>
				t.setValue(s.createUserNotes).onChange(async (v) => {
					s.createUserNotes = v;
					await plugin.saveSettings();
				}),
			);

		// ── 书架外观 ──
		new Setting(containerEl).setName('书架外观').setHeading();

		new Setting(containerEl)
			.setName('默认视图')
			.setDesc('封面墙靠视觉记忆挑书；书脊墙靠书名扫读定位，藏书多时一屏可见；列表用于查数据。三者共用筛选与排序。')
			.addDropdown((d) =>
				d
					.addOptions({ wall: '封面墙', spine: '书脊墙', list: '列表' })
					.setValue(s.shelfView)
					.onChange(async (v) => {
						s.shelfView = v as typeof s.shelfView;
						await plugin.saveSettings();
						await plugin.refreshShelfView();
					}),
			);

		new Setting(containerEl)
			.setName('封面墙密度')
			.setDesc('封面宽度：大 180px / 中 140px / 小 100px。仅封面墙生效。')
			.addDropdown((d) =>
				d
					.addOptions({ large: '大', medium: '中', small: '小' })
					.setValue(s.wallDensity)
					.onChange(async (v) => {
						s.wallDensity = v as typeof s.wallDensity;
						await plugin.saveSettings();
						await plugin.refreshShelfView();
					}),
			);

		new Setting(containerEl)
			.setName('书脊宽度')
			.setDesc('书脊墙的书脊宽度：窄 28px / 标准 34px / 宽 42px。与封面墙密度互相独立 —— 一套数值套两种模式没有意义。')
			.addDropdown((d) =>
				d
					.addOptions({ narrow: '窄', standard: '标准', wide: '宽' })
					.setValue(s.spineWidth)
					.onChange(async (v) => {
						s.spineWidth = v as typeof s.spineWidth;
						await plugin.saveSettings();
						await plugin.refreshShelfView();
					}),
			);

		// ── 笔记外观 ──
		new Setting(containerEl).setName('笔记外观').setHeading();

		new Setting(containerEl)
			.setName('模板')
			.setDesc('card 带 callout 容器，minimal 纯引用块，academic 简洁学术风。')
			.addDropdown((d) =>
				d
					.addOptions({ card: '卡片', minimal: '极简', academic: '学术' })
					.setValue(s.theme)
					.onChange(async (v) => {
						s.theme = v as typeof s.theme;
						await plugin.saveSettings();
					}),
			);

		new Setting(containerEl)
			.setName('Bases 书架卡片尺寸')
			.setDesc('影响「书架视图」按钮打开的 .base 文件里的卡片尺寸，与上面的插件内书架无关。')
			.addDropdown((d) =>
				d
					.addOptions({ comfortable: '舒适', compact: '紧凑' })
					.setValue(s.density)
					.onChange(async (v) => {
						s.density = v as typeof s.density;
						await plugin.saveSettings();
						await plugin.rebuildBase();
					}),
			);

		new Setting(containerEl)
			.setName('过滤图片占位符')
			.setDesc('划线原文中的 [图片] 会被移除。')
			.addToggle((t) =>
				t.setValue(s.stripImagePlaceholders).onChange(async (v) => {
					s.stripImagePlaceholders = v;
					await plugin.saveSettings();
				}),
			);

		new Setting(containerEl)
			.setName('写入扩展元数据')
			.setDesc('在 frontmatter 中额外写入出版社、ISBN、评分等字段。')
			.addToggle((t) =>
				t.setValue(s.includeExtendedMeta).onChange(async (v) => {
					s.includeExtendedMeta = v;
					await plugin.saveSettings();
				}),
			);

		// ── 维护 ──
		new Setting(containerEl).setName('维护').setHeading();

		new Setting(containerEl)
			.setName('重建书架文件')
			.setDesc('重新生成 .base 文件。书籍笔记本身不受影响。')
			.addButton((b) =>
				b.setButtonText('重建').onClick(async () => {
					await plugin.rebuildBase();
					new Notice('书架文件已重建');
				}),
			);

		new Setting(containerEl)
			.setName('当前版本')
			.setDesc(`插件 ${plugin.manifest.version} · Obsidian ${plugin.appVersion}`)
			.addExtraButton((b) =>
				b
					.setIcon('info')
					.setTooltip('读痕 ReadTrace')
					.onClick(() => {
						new Notice('读痕 ReadTrace —— 第一阶段：本地渲染与写入验证');
					}),
			);
	}

	/** 检查数据文件并把结果直接展示在设置页 */
	private async checkExportFile(): Promise<void> {
		const { plugin } = this;
		const status = await plugin.dataSourceAuthStatus();
		if (!status.configured) {
			new Notice(status.reason ?? '尚未配置数据文件路径');
			return;
		}
		if (!status.valid) {
			new Notice(`数据文件不可用：${status.reason ?? '未知原因'}`, 8000);
			return;
		}
		const acc = status.account;
		const parts = [`书架 ${acc?.shelfCount ?? 0} 条`, `有笔记 ${acc?.notebookCount ?? 0} 本`];
		new Notice(`数据文件可用：${parts.join(' · ')}`, 5000);
		// 重新渲染以显示最新警告
		this.display();
	}

	/**
	 * 展示数据源警告。
	 *
	 * 警告分两类：文件自带的（写入方记的，例如「某本书数据没拉全」）
	 * 与插件校验发现的（例如某条划线缺 bookmarkId）。
	 * 不展示的话，用户只会看到「笔记少了」而不知道原因。
	 */
	private async renderWarnings(containerEl: HTMLElement): Promise<void> {
		const warnings = await this.plugin.getDataSourceWarnings();
		if (warnings.length === 0) return;

		new Setting(containerEl)
			.setName(`数据文件有 ${warnings.length} 条警告`)
			.setDesc('部分数据被跳过，其余数据不受影响。逐条列在下面，便于定位问题：');

		const pre = containerEl.createEl('pre', { cls: 'rt-warnings' });
		pre.createEl('code', { text: warnings.map((w) => `· ${w}`).join('\n') });
	}
}
