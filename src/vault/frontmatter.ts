/**
 * frontmatter 解析与保序合并。
 *
 * 为什么不用 Obsidian 的 parseYaml / stringifyYaml：
 * 那两个函数会丢掉注释、把字段重排、并且对值做类型推断，
 * 用户在属性面板里加的备注一同步就没了。
 *
 * 这里采用「原样文本 + 最小干预」策略：
 * - 解析只提取 key → 原始值文本，不做类型转换
 * - 合并只替换插件管辖的键，其余行原样保留（含注释与空行）
 * - 输出是确定性的：相同输入 → 相同字节
 */

/** frontmatter 中的一行，保留原始文本以便无损回写 */
interface FmLine {
	/** 原始整行文本（含缩进与注释），插件不改动时原样输出 */
	raw: string;
	/** 顶层键名。非键值行（注释、空行、列表项）为 null */
	key: string | null;
}

/** 解析后的 frontmatter */
export interface ParsedFrontmatter {
	/** 原始 YAML 文本，不含首尾 `---` 分隔行 */
	raw: string;
	/** 行模型，保留顺序 */
	lines: FmLine[];
	/** 顶层键 → 原始值文本。键值行才入表 */
	values: Map<string, string>;
}

/** 匹配顶层键：`key:` 或 `key: value`。缩进键（嵌套）不匹配。 */
const TOP_KEY_RE = /^([A-Za-z_][A-Za-z0-9_\-]*)\s*:(.*)$/;

/** 匹配 frontmatter 起始分隔行 */
const FENCE_RE = /^---[ \t]*$/;

/**
 * 拆出 frontmatter 与正文。
 *
 * 只承认文件开头的 `---` 块。`---` 之前有任何非空内容即视为无 frontmatter。
 * 返回的 body 保留 frontmatter 结束后的全部内容（含前导空行）。
 */
export function splitFrontmatter(content: string): { yaml: string | null; body: string } {
	const normalized = content.replace(/^\uFEFF/, '');
	const firstNl = normalized.indexOf('\n');
	const firstLine = firstNl === -1 ? normalized : normalized.slice(0, firstNl);
	if (!FENCE_RE.test(firstLine)) return { yaml: null, body: normalized };

	const rest = firstNl === -1 ? '' : normalized.slice(firstNl + 1);
	const lines = rest.split('\n');

	for (let i = 0; i < lines.length; i++) {
		if (FENCE_RE.test(lines[i])) {
			const yaml = lines.slice(0, i).join('\n');
			const body = lines.slice(i + 1).join('\n');
			return { yaml, body };
		}
	}
	// 没有闭合分隔线：整块当正文，避免误吞内容
	return { yaml: null, body: normalized };
}

/** 解析 frontmatter 文本为行模型 */
export function parseFrontmatter(yaml: string): ParsedFrontmatter {
	const rawLines = yaml === '' ? [] : yaml.split('\n');
	const lines: FmLine[] = [];
	const values = new Map<string, string>();

	for (const raw of rawLines) {
		const m = TOP_KEY_RE.exec(raw);
		if (m) {
			const key = m[1];
			const value = m[2].trim();
			lines.push({ raw, key });
			// 同名键后出现者覆盖，与 YAML 语义一致
			values.set(key, value);
		} else {
			lines.push({ raw, key: null });
		}
	}

	return { raw: yaml, lines, values };
}

/** 读出某个键的原始值文本，未定义返回 undefined */
export function fmGet(fm: ParsedFrontmatter, key: string): string | undefined {
	return fm.values.get(key);
}

/**
 * 读出字符串值并去掉 YAML 引号。
 *
 * 只处理插件自己写入的双引号形式与无引号形式。
 */
export function fmGetString(fm: ParsedFrontmatter, key: string): string | undefined {
	const v = fm.values.get(key);
	if (v === undefined) return undefined;
	return unquoteYamlString(v);
}

/** 读出数值，非数值返回 undefined */
export function fmGetNumber(fm: ParsedFrontmatter, key: string): number | undefined {
	const v = fm.values.get(key);
	if (v === undefined) return undefined;
	const n = Number(v.replace(/^["']|["']$/g, ''));
	return Number.isFinite(n) ? n : undefined;
}

/** 去掉 YAML 字符串的包裹引号并还原转义 */
export function unquoteYamlString(value: string): string {
	const t = value.trim();
	if (t.length >= 2 && t.startsWith('"') && t.endsWith('"')) {
		return t
			.slice(1, -1)
			.replace(/\\n/g, '\n')
			.replace(/\\"/g, '"')
			.replace(/\\\\/g, '\\');
	}
	if (t.length >= 2 && t.startsWith("'") && t.endsWith("'")) {
		return t.slice(1, -1).replace(/''/g, "'");
	}
	return t;
}

/**
 * 读出数组值。
 *
 * 只支持行内形式 `[a, b]`。多行 `- item` 形式涉及缩进状态，
 * 本插件写入的都是行内形式，因此不做多行解析。
 */
export function fmGetList(fm: ParsedFrontmatter, key: string): string[] {
	const v = fm.values.get(key);
	if (v === undefined) return [];
	const t = v.trim();
	if (!t.startsWith('[') || !t.endsWith(']')) return [];
	const inner = t.slice(1, -1).trim();
	if (!inner) return [];
	return splitYamlInlineList(inner).map((s) => unquoteYamlString(s)).filter((s) => s !== '');
}

/** 按顶层逗号切分行内数组，跳过引号内的逗号 */
function splitYamlInlineList(inner: string): string[] {
	const out: string[] = [];
	let buf = '';
	let quote: '"' | "'" | null = null;
	for (let i = 0; i < inner.length; i++) {
		const ch = inner[i];
		if (quote) {
			buf += ch;
			if (ch === '\\' && quote === '"' && i + 1 < inner.length) {
				buf += inner[++i];
				continue;
			}
			if (ch === quote) quote = null;
			continue;
		}
		if (ch === '"' || ch === "'") {
			quote = ch;
			buf += ch;
			continue;
		}
		if (ch === ',') {
			out.push(buf.trim());
			buf = '';
			continue;
		}
		buf += ch;
	}
	if (buf.trim()) out.push(buf.trim());
	return out;
}

/**
 * 保序合并 frontmatter。
 *
 * @param existing 磁盘上已有的 frontmatter（可能为 null，即文件没有 frontmatter）
 * @param managed  插件管辖的键值，值为已格式化好的 YAML 值文本（含引号）
 * @returns 合并后的 YAML 文本（不含首尾 `---`）
 *
 * 行为：
 * - 已有文件：只替换 managed 中出现的键，其余行原样保留。
 *   键不存在则追加到末尾。
 * - 无 frontmatter：直接用 managed 生成。
 * - 值为 null 表示「删除该键」。用于清理已废弃的字段。
 */
export function mergeFrontmatter(
	existing: ParsedFrontmatter | null,
	managed: Record<string, string | null>,
): string {
	if (!existing) {
		return Object.entries(managed)
			.filter(([, v]) => v !== null)
			.map(([k, v]) => `${k}: ${v}`)
			.join('\n');
	}

	const pending = new Map(Object.entries(managed));
	const out: string[] = [];

	// 定位最后一个键值行。新键追加在它之后，而不是文件末尾 ——
	// 否则源文件 frontmatter 尾部若有空行或注释，新键会落到空行下面，
	// 既难看又让输出取决于源文件的空白布局。
	let lastKeyLine = -1;
	for (let i = 0; i < existing.lines.length; i++) {
		if (existing.lines[i].key !== null) lastKeyLine = i;
	}

	for (let i = 0; i < existing.lines.length; i++) {
		const line = existing.lines[i];
		// 最后一个键值行之后的空白行没有语义，丢弃。
		// 否则新键会被空行隔开，且输出取决于源文件的空白布局。
		if (line.key === null && i > lastKeyLine && line.raw.trim() === '') continue;
		if (line.key === null) {
			out.push(line.raw);
			continue;
		}
		if (!pending.has(line.key)) {
			out.push(line.raw);
			continue;
		}
		const next = pending.get(line.key);
		pending.delete(line.key);
		if (next === null) continue; // 删除该键
		out.push(`${line.key}: ${next}`);

		if (i === lastKeyLine) {
			// 按 managed 的声明顺序追加新键，保证确定性
			for (const [key, value] of Object.entries(managed)) {
				if (!pending.has(key)) continue;
				if (value === null) continue;
				out.push(`${key}: ${value}`);
				pending.delete(key);
			}
		}
	}

	// 整个 frontmatter 没有任何键值行（全是注释/空行）：追加到末尾
	for (const [key, value] of Object.entries(managed)) {
		if (!pending.has(key)) continue;
		if (value === null) continue;
		out.push(`${key}: ${value}`);
	}

	// 丢掉末尾空行：frontmatter 内的尾部空行没有语义，
	// 保留它会让输出取决于源文件是否多一个换行，破坏确定性。
	while (out.length > 0 && out[out.length - 1].trim() === '') out.pop();

	return out.join('\n');
}

/** 重新拼装带 frontmatter 的文件内容 */
export function joinFrontmatter(yaml: string, body: string): string {
	const trimmedBody = body.replace(/^\n+/, '');
	if (yaml.trim() === '') return trimmedBody;
	return `---\n${yaml}\n---\n${trimmedBody}`;
}

/** 生成文件时用：把 managed 键值直接渲染为 frontmatter */
export function buildFrontmatter(managed: Record<string, string>): string {
	return Object.entries(managed)
		.map(([k, v]) => `${k}: ${v}`)
		.join('\n');
}
