/**
 * 共享哈希。
 *
 * 约束：纯同步、无依赖、跨平台结果一致。
 * 多设备 + 双同步引擎环境下，哈希值必须在任何设备上相同，
 * 因此不能用 crypto.subtle（异步）也不能用依赖平台实现的算法。
 */

/** FNV-1a 32 位标准偏移基数 */
const FNV_OFFSET_BASIS = 0x811c9dc5;
/** FNV 质数 */
const FNV_PRIME = 0x01000193;
/** 第二路种子。取自 FNV-1a 的另一组常用初值，与第一路互不相关。 */
const FNV_SEED_B = 0x9747b28c;

/**
 * FNV-1a 32 位哈希。
 *
 * 按 UTF-16 code unit 遍历，因此对 emoji 等代理对也保持跨平台一致。
 */
export function fnv1a32(input: string, seed: number = FNV_OFFSET_BASIS): number {
	let hash = seed;
	for (let i = 0; i < input.length; i++) {
		hash ^= input.charCodeAt(i);
		hash = Math.imul(hash, FNV_PRIME);
	}
	return hash >>> 0;
}

/** 8 位十六进制短哈希。用于 block ID 这类需要短且稳定的场景。 */
export function shortHash(input: string): string {
	return fnv1a32(input).toString(16).padStart(8, '0');
}

/**
 * 内容指纹：两路不同种子的 FNV-1a 组合为 16 位十六进制。
 *
 * 用于幂等写入判定。这里不能只图短 —— 哈希碰撞会导致「该写的不写」，
 * 直接表现为数据静默停留在旧版本。两路独立种子把碰撞概率压到
 * 单书内容规模下可忽略。
 */
export function contentHash(input: string): string {
	const a = fnv1a32(input, FNV_OFFSET_BASIS).toString(16).padStart(8, '0');
	const b = fnv1a32(input, FNV_SEED_B).toString(16).padStart(8, '0');
	return a + b;
}

/** 指纹字符串：把若干字段拼成稳定键后取短哈希 */
export function fingerprintHash(parts: Array<string | number | boolean | undefined | null>): string {
	return shortHash(parts.map((p) => (p === undefined || p === null ? '' : String(p))).join('\u0001'));
}
