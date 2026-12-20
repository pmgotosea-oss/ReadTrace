/**
 * 插件设置。
 *
 * 这里没有密钥 —— 插件不持有任何凭据。
 * 数据从库内的一个 JSON 文件读，文件由外部写入。
 * 这样 data.json 被同步到其他设备时不会带上凭据，插件也不需要处理鉴权与限流。
 */

import type { DensityLevel, TemplateThemeId } from './types';
import {
	normalizeSpineWidth,
	normalizeViewMode,
	normalizeWallDensity,
	type ShelfViewMode,
	type SpineWidth,
	type WallDensity,
} from './view/shelfLayout';

/**
 * 数据来源。
 *
 * - `demo`  内置样例，用于在没有数据文件时验证全流程
 * - `file`  读库内的 JSON 数据文件（格式见 src/source/exportSchema.ts）
 * - `none`  未配置
 *
 * 没有「直连微信读书」这一项 —— 插件不发网络请求。详见 src/source/fileSource.ts 头注释。
 */
export type DataSourceKind = 'demo' | 'file' | 'none';

export interface ReadTraceSettings {
	/** 生成层笔记目录（vault 内相对路径） */
	booksFolder: string;
	/** 书架 Base 文件路径 */
	baseFilePath: string;
	/** 永久笔记（划线卡片）目录 */
	cardsFolder: string;
	/** 笔记模板主题 */
	theme: TemplateThemeId;
	/** 视觉密度（划线面板） */
	density: DensityLevel;
	/** 书架视图模式：封面墙 / 书脊墙 / 列表 */
	shelfView: ShelfViewMode;
	/** 封面墙密度档位 */
	wallDensity: WallDensity;
	/** 书脊墙书脊宽度档位 */
	spineWidth: SpineWidth;
	/** 过滤 [图片] 占位符 */
	stripImagePlaceholders: boolean;
	/** 写入扩展元数据（出版社 / ISBN / 评分） */
	includeExtendedMeta: boolean;
	/** 是否为每本书创建用户层笔记空壳 */
	createUserNotes: boolean;
	/** 数据来源 */
	dataSource: DataSourceKind;
	/** 数据文件的 vault 内相对路径。仅 dataSource === 'file' 时使用 */
	exportFilePath: string;
	/**
	 * 旧版本遗留字段。
	 *
	 * 插件早已不需要 API Key。保留字段只为让旧 data.json 能被
	 * normalizeSettings 干净地读进来，不参与任何逻辑。
	 */
	apiKeySecretId?: string;
}

export const DEFAULT_SETTINGS: ReadTraceSettings = {
	booksFolder: '微信读书',
	baseFilePath: '微信读书/书架.base',
	cardsFolder: '划线卡片',
	theme: 'card',
	density: 'comfortable',
	shelfView: 'wall',
	wallDensity: 'medium',
	spineWidth: 'standard',
	stripImagePlaceholders: false,
	includeExtendedMeta: false,
	createUserNotes: true,
	dataSource: 'demo',
	exportFilePath: '微信读书/weread-export.json',
};

const DATA_SOURCE_KINDS: readonly DataSourceKind[] = ['demo', 'file', 'none'];

/**
 * 归一化数据来源。
 *
 * 兼容旧版：旧 data.json 里是 `useDemoData: true/false`，没有 `dataSource`。
 * 直接读会得到 undefined → 落回默认 'demo'，用户升级后会发现
 * 「我明明关了演示数据」却还在用演示数据。因此显式迁移。
 */
function normalizeDataSource(raw: Partial<ReadTraceSettings> & { useDemoData?: unknown }): DataSourceKind {
	const v = raw.dataSource;
	if (DATA_SOURCE_KINDS.includes(v as DataSourceKind)) return v as DataSourceKind;
	// 旧字段迁移：useDemoData === false 表示用户想要真实数据 → 落到 file
	if (raw.useDemoData === false) return 'file';
	return DEFAULT_SETTINGS.dataSource;
}

/** 路径类字段：非空字符串才采纳，其余落回默认 */
function normalizePath(raw: unknown, fallback: string): string {
	return typeof raw === 'string' && raw.trim() ? raw.trim() : fallback;
}

/** 枚举字段：只认白名单里的值 */
function normalizeEnum<T extends string>(raw: unknown, allowed: readonly T[], fallback: T): T {
	return typeof raw === 'string' && (allowed as readonly string[]).includes(raw) ? (raw as T) : fallback;
}

const THEMES: readonly TemplateThemeId[] = ['minimal', 'card', 'academic'];
const DENSITIES: readonly DensityLevel[] = ['comfortable', 'compact'];

/**
 * 合并持久化数据与默认值，容忍旧版本缺字段。
 *
 * 枚举字段额外走归一化：data.json 可能是手改的、也可能是旧版本写的，
 * 脏值一律落回默认，而不是让视图层拿到一个不认识的档位。
 *
 * ── 为什么不直接 `{...DEFAULT_SETTINGS, ...src}` ──
 * 那样写的话，data.json 里显式的 `"booksFolder": null` 或手改留下的
 * `undefined` 会把默认值覆盖成空值 —— 书架目录变成 undefined，
 * 后续 ensureFolder / 路径拼接拿到 undefined，行为不可预期。
 * 路径、布尔、枚举逐个过一遍类型，脏值一律落回默认。
 *
 * ── 为什么 theme / density 也要白名单 ──
 * 渲染层靠 `opts.theme === 'card'` 之类做分支，没有 else 兜底。
 * 一个 `theme: "dark"` 会让所有 callout 静默消失，样式塌成另一种形态
 * 而不是报错 —— 这类问题极难从界面上反推。
 */
export function normalizeSettings(raw: unknown): ReadTraceSettings {
	const src = (raw && typeof raw === 'object' ? raw : {}) as Partial<ReadTraceSettings> & {
		useDemoData?: unknown;
	};
	const d = DEFAULT_SETTINGS;

	return {
		booksFolder: normalizePath(src.booksFolder, d.booksFolder),
		baseFilePath: normalizePath(src.baseFilePath, d.baseFilePath),
		cardsFolder: normalizePath(src.cardsFolder, d.cardsFolder),
		theme: normalizeEnum(src.theme, THEMES, d.theme),
		density: normalizeEnum(src.density, DENSITIES, d.density),
		shelfView: normalizeViewMode(src.shelfView),
		wallDensity: normalizeWallDensity(src.wallDensity),
		spineWidth: normalizeSpineWidth(src.spineWidth),
		stripImagePlaceholders:
			typeof src.stripImagePlaceholders === 'boolean' ? src.stripImagePlaceholders : d.stripImagePlaceholders,
		includeExtendedMeta:
			typeof src.includeExtendedMeta === 'boolean' ? src.includeExtendedMeta : d.includeExtendedMeta,
		createUserNotes: typeof src.createUserNotes === 'boolean' ? src.createUserNotes : d.createUserNotes,
		dataSource: normalizeDataSource(src),
		exportFilePath: normalizePath(src.exportFilePath, d.exportFilePath),
	};
}
