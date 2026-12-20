/**
 * Bases 文件生成器。
 *
 * 书架视图不自己造 UI —— 直接生成 `.base` 文件交给 Obsidian 的 Bases 核心插件渲染。
 * 这样做的收益：筛选、排序、分组、搜索、导出 CSV 全部免费获得，且与用户的主题天然一致。
 *
 * 语法依据（已对照本机 Obsidian 1.15.1 的 app.js 核实，非猜测）：
 * - 顶层字段：filters / formulas / properties / summaries / views
 * - view 字段：type / name / filters / groupBy{property,direction} / groupOrder /
 *   order / sort[{property,direction}] / limit / summaries
 *   另有 view 专属配置以「扁平键」形式与上述字段平级（走 default 分支存入 data，
 *   序列化时原样写出，因此手写安全）
 * - cards 视图的扁平键：image（图片属性名）、imageFit（"contain" 或省略即 cover）、
 *   imageAspectRatio（数字，默认 1）、cardSize（数字，默认 200）
 * - property 引用：不带前缀时默认是 note 属性；`note.x` / `formula.x` / `file.x` 显式区分
 * - sort.direction 只接受 "ASC" / "DESC"
 * - 算术运算任一侧为空值 → 结果为空值；字符串 `+` 遇空值按空串处理
 *
 * 输出的 YAML 必须确定性：相同选项 → 相同字节。字段顺序固定，不依赖对象遍历。
 */

import type { DensityLevel } from '../types';
import { TYPE_KEY, TYPE_VALUE } from './schema';

/** 视图类型。带最低 Obsidian 版本要求，用于生成时按版本降级。 */
export const VIEW_MIN_VERSION: Record<BaseViewType, string> = {
	table: '1.9.0',
	cards: '1.9.0',
	list: '1.10.0',
	kanban: '1.14.0',
};

export type BaseViewType = 'table' | 'cards' | 'list' | 'kanban';

export interface BaseViewSpec {
	type: BaseViewType;
	name: string;
	/** view 级筛选，YAML 值。省略则不加 */
	filters?: unknown;
	groupBy?: { property: string; direction: 'ASC' | 'DESC' };
	/** groupOrder：显式定序并限定显示哪些分组。空数组会隐藏全部分组，因此省略即「全部显示」。 */
	groupOrder?: string[];
	/** order：决定显示哪些属性、顺序如何 */
	order?: string[];
	sort?: Array<{ property: string; direction: 'ASC' | 'DESC' }>;
	limit?: number;
	/** cards 专属 */
	image?: string;
	imageFit?: 'cover' | 'contain';
	imageAspectRatio?: number;
	cardSize?: number;
}

export interface BaseFileSpec {
	/** 顶层筛选。书架场景固定为 type + weread_id 双条件 */
	filters: unknown;
	formulas?: Record<string, string>;
	/** 属性显示名：propertyId → 中文名 */
	displayNames?: Record<string, string>;
	views: BaseViewSpec[];
}

export interface BuildBaseOptions {
	/** 书籍笔记所在目录（vault 内相对路径，空串表示根目录）。用于限定范围 */
	folder: string;
	/** 当前 Obsidian 版本。低于视图最低版本时自动降级 */
	appVersion: string;
	/** 视觉密度。影响卡片尺寸 */
	density?: DensityLevel;
	/** 是否包含 kanban 视图 */
	includeKanban?: boolean;
}

/** 语义化版本比较：a >= b 返回 true */
export function versionAtLeast(a: string, b: string): boolean {
	const pa = a.split('.').map((n) => parseInt(n, 10) || 0);
	const pb = b.split('.').map((n) => parseInt(n, 10) || 0);
	for (let i = 0; i < 3; i++) {
		const x = pa[i] ?? 0;
		const y = pb[i] ?? 0;
		if (x > y) return true;
		if (x < y) return false;
	}
	return true;
}

/** 卡片尺寸：舒适档给大卡，紧凑档多显示几本 */
function cardSizeFor(density: DensityLevel): number {
	return density === 'compact' ? 160 : 200;
}

/**
 * 生成书架 Base 文件内容。
 *
 * 公式说明（全部经过 1.15.1 行为核实）：
 * - `if(status, ...)` 缺失属性时 condition 为 null → 走 else 返回 null，不报错
 * - 字符串 `+` 遇 null 按空串处理，可安全拼接
 * - 不使用 `.length`（未实现）与 `.padStart`（未实现）
 */
export function buildShelfBase(opts: BuildBaseOptions): string {
	const density = opts.density ?? 'comfortable';
	const size = cardSizeFor(density);
	const canList = versionAtLeast(opts.appVersion, VIEW_MIN_VERSION.list);
	const canKanban =
		opts.includeKanban !== false && versionAtLeast(opts.appVersion, VIEW_MIN_VERSION.kanban);

	// 顶层筛选：限定本插件的生成层文件。
	// 用 type + weread_id 双条件而非单 tag，避免用户往普通笔记加同名 tag 时被误收。
	const rootFilters = {
		and: [
			`${TYPE_KEY} == "${TYPE_VALUE}"`,
			'file.hasProperty("weread_id")',
			...(opts.folder ? [`file.inFolder("${escapeFormulaString(opts.folder)}")`] : []),
		],
	};

	const formulas: Record<string, string> = {
		// 进度条字符画：纯字符串拼接，不依赖未实现的方法
		progress_bar:
			'if(progress, "▮".repeat((progress / 10).floor()) + "▯".repeat(10 - (progress / 10).floor()), "")',
		// 笔记总数 = 划线 + 想法 + 书签。reviewCount 已含个人点评，不重复加。
		// 每个字段单独用 if 兜底为 0：算术运算任一侧为 null 会整体返回 null，
		// 只在条件里做 || 保护是不够的 —— 划线有值而想法缺失时会显示空白。
		total_notes: 'if(notes_count, notes_count, 0) + if(thoughts_count, thoughts_count, 0) + if(bookmarks_count, bookmarks_count, 0)',
		// 阅读时长：秒 → 小时（保留一位小数）
		read_hours: 'if(read_time, (read_time / 3600).toFixed(1) + " 小时", "")',
		// 链接展示：把 URL 属性转成带文字的链接
		open_reader: 'if(reader_link, link(reader_link, "打开阅读"), "")',
	};

	const displayNames: Record<string, string> = {
		'file.name': '书名',
		author: '作者',
		category: '分类',
		status: '状态',
		progress: '进度',
		'formula.progress_bar': '进度条',
		'formula.total_notes': '笔记数',
		notes_count: '划线',
		thoughts_count: '想法',
		bookmarks_count: '书签',
		'formula.read_hours': '时长',
		last_read: '最近阅读',
		finish_date: '读完日期',
		shelves: '书单',
		'formula.open_reader': '阅读器',
		cover: '封面',
	};

	const views: BaseViewSpec[] = [
		{
			type: 'table',
			name: '全部',
			order: [
				'file.name',
				'author',
				'status',
				'formula.progress_bar',
				'formula.total_notes',
				'formula.read_hours',
				'last_read',
			],
			sort: [{ property: 'last_read', direction: 'DESC' }],
		},
		{
			type: 'cards',
			name: '封面墙',
			image: 'cover',
			imageFit: 'cover',
			// 微信读书封面是竖版，2:3 比 1:1 更贴近真实比例
			imageAspectRatio: 1.5,
			cardSize: size,
			order: ['file.name', 'author', 'formula.progress_bar'],
			sort: [{ property: 'last_read', direction: 'DESC' }],
		},
		{
			type: 'table',
			name: '在读',
			filters: { and: ['status == "在读"'] },
			order: ['file.name', 'author', 'formula.progress_bar', 'formula.read_hours', 'last_read'],
			sort: [{ property: 'last_read', direction: 'DESC' }],
		},
		{
			type: 'table',
			name: '读完',
			filters: { and: ['status == "读完"'] },
			order: ['file.name', 'author', 'formula.total_notes', 'finish_date'],
			sort: [{ property: 'finish_date', direction: 'DESC' }],
		},
		{
			type: 'table',
			name: '划线最多',
			filters: { and: ['formula.total_notes > 0'] },
			order: ['file.name', 'author', 'formula.total_notes', 'notes_count', 'thoughts_count'],
			sort: [{ property: 'formula.total_notes', direction: 'DESC' }],
		},
	];

	if (canList) {
		views.push({
			type: 'list',
			name: '书单',
			groupBy: { property: 'shelves', direction: 'ASC' },
			order: ['file.name', 'author'],
		});
	}

	if (canKanban) {
		views.push({
			type: 'kanban',
			name: '状态看板',
			groupBy: { property: 'status', direction: 'ASC' },
			// groupOrder 显式定序：未读 → 在读 → 读完，符合阅读的自然推进方向
			groupOrder: ['未读', '在读', '读完'],
			order: ['file.name', 'author', 'formula.progress_bar'],
		});
	}

	return renderBaseFile({ filters: rootFilters, formulas, displayNames, views });
}

/** 公式字符串里的双引号转义 */
function escapeFormulaString(value: string): string {
	return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

/** YAML 标量：需要时加引号 */
function yamlScalar(value: string): string {
	if (value === '') return '""';
	// 含特殊字符或可能被解释为其他类型时加双引号
	if (/^[\w一-龥][\w一-龥 \-./]*$/.test(value) && !/^(true|false|null|yes|no|on|off)$/i.test(value)) {
		return value;
	}
	return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

/**
 * 筛选语句的 YAML 标量。
 *
 * 必须用单引号包裹：表达式内部大量使用双引号（`status == "在读"`），
 * 用双引号包裹会要求转义，生成的 YAML 既难读又容易出错。
 * 单引号内只需把单引号自身翻倍。
 */
function yamlStatement(value: string): string {
	return `'${value.replace(/'/g, "''")}'`;
}

/** 渲染 filters 树 */
function renderFilters(node: unknown, indent: string): string[] {
	const out: string[] = [];
	if (typeof node === 'string') {
		out.push(`${indent}- ${yamlStatement(node)}`);
		return out;
	}
	if (node && typeof node === 'object') {
		for (const [conj, children] of Object.entries(node as Record<string, unknown>)) {
			out.push(`${indent}${conj}:`);
			const list = Array.isArray(children) ? children : [children];
			for (const child of list) {
				out.push(...renderFilters(child, indent + '  '));
			}
		}
	}
	return out;
}

/**
 * 渲染 .base 文件。
 *
 * 字段顺序固定：filters → formulas → properties → views。
 * 渲染纯函数：相同 spec → 相同字节。
 */
export function renderBaseFile(spec: BaseFileSpec): string {
	const out: string[] = [];

	out.push('filters:');
	out.push(...renderFilters(spec.filters, '  '));

	if (spec.formulas && Object.keys(spec.formulas).length > 0) {
		out.push('formulas:');
		for (const [name, expr] of Object.entries(spec.formulas)) {
			// 公式一律用单引号包裹：表达式里的双引号无需转义，可读性最好
			out.push(`  ${name}: '${expr.replace(/'/g, "''")}'`);
		}
	}

	if (spec.displayNames && Object.keys(spec.displayNames).length > 0) {
		out.push('properties:');
		for (const [prop, name] of Object.entries(spec.displayNames)) {
			out.push(`  ${yamlKey(prop)}:`);
			out.push(`    displayName: ${yamlScalar(name)}`);
		}
	}

	out.push('views:');
	for (const v of spec.views) {
		out.push(`  - type: ${v.type}`);
		out.push(`    name: ${yamlScalar(v.name)}`);

		if (v.limit) out.push(`    limit: ${v.limit}`);

		if (v.image) out.push(`    image: ${yamlScalar(v.image)}`);
		if (v.imageFit === 'contain') out.push('    imageFit: contain');
		if (v.imageAspectRatio != null) out.push(`    imageAspectRatio: ${v.imageAspectRatio}`);
		if (v.cardSize != null) out.push(`    cardSize: ${v.cardSize}`);

		if (v.filters) {
			out.push('    filters:');
			out.push(...renderFilters(v.filters, '      '));
		}

		if (v.groupBy) {
			out.push('    groupBy:');
			out.push(`      property: ${yamlKey(v.groupBy.property)}`);
			out.push(`      direction: ${v.groupBy.direction}`);
		}

		if (v.groupOrder && v.groupOrder.length > 0) {
			out.push('    groupOrder:');
			for (const g of v.groupOrder) out.push(`      - ${yamlScalar(g)}`);
		}

		if (v.order && v.order.length > 0) {
			out.push('    order:');
			for (const p of v.order) out.push(`      - ${yamlKey(p)}`);
		}

		if (v.sort && v.sort.length > 0) {
			out.push('    sort:');
			for (const s of v.sort) {
				out.push(`      - property: ${yamlKey(s.property)}`);
				out.push(`        direction: ${s.direction}`);
			}
		}
	}

	return out.join('\n') + '\n';
}

/** 属性 ID 作 YAML 键：`note.x` / `formula.x` / `file.x` 含点号，需加引号才安全 */
function yamlKey(key: string): string {
	if (key.includes('.') || key.includes('[')) return `"${key}"`;
	return key;
}
