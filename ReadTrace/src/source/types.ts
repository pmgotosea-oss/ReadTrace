/**
 * 数据源抽象。
 *
 * 设计意图：把「数据从哪来」与「数据怎么落地」彻底解耦。
 * 本版本不包含任何网络实现 —— 网关连接器留作后续增量。
 * 视图层、渲染层、写入层只依赖本文件定义的接口，因此可以在没有数据源的情况下
 * 完整开发与测试。
 */

import type {
	BookMeta,
	BookPayload,
	BookProgress,
	Fingerprint,
	NotebookEntry,
	ShelfItem,
} from '../types';

/** 分页游标 */
export interface Cursor {
	lastSort?: number;
	hasMore: boolean;
}

/** 分页结果 */
export interface Paged<T> {
	items: T[];
	cursor: Cursor;
}

/** 认证状态。用于设置页展示与错误引导。 */
export interface AuthStatus {
	/** 是否已配置凭据 */
	configured: boolean;
	/** 凭据是否可用（已通过验证）。未配置时为 false。 */
	valid: boolean;
	/** 账号概况，供设置页回显以确认连的是自己的账号 */
	account?: {
		shelfCount: number;
		notebookCount: number;
		registeredAt?: number;
	};
	/** 不可用时的原因，直接展示给用户 */
	reason?: string;
}

/**
 * 数据源接口。
 *
 * 实现方约定：
 * - 所有方法都可能失败，失败时抛出 DataSourceError，不返回半成品数据。
 * - 不做单位转换，时间戳保持 Unix 秒，时长保持秒。
 * - readerLink / deepLink 必须原样透传，禁止自行拼接 weread:// 或 https://weread.qq.com/ 链接。
 * - 分页使用游标，不使用 offset / limit。
 */
export interface DataSource {
	readonly id: string;
	readonly displayName: string;

	/** 认证状态。不发起实际数据请求。 */
	authStatus(): Promise<AuthStatus>;

	/** 书架快照。一次调用返回全部条目。 */
	shelf(): Promise<ShelfItem[]>;

	/** 笔记概览，游标分页。 */
	notebooks(cursor?: Cursor): Promise<Paged<NotebookEntry>>;

	/** 单本书完整数据包：划线 + 想法 + 章节 + 进度。 */
	book(bookId: string): Promise<BookPayload>;

	/** 书籍扩展元数据，按需补全。 */
	bookMeta(bookId: string): Promise<BookMeta>;

	/** 阅读进度。单本查询，成本高，应由调用方决定是否需要。 */
	progress(bookId: string): Promise<BookProgress>;

	/** 由概览条目计算指纹，用于增量判定。 */
	fingerprintOf(entry: NotebookEntry, item?: ShelfItem): Fingerprint;
}

/** 数据源错误。code 用于分支处理，message 用于展示。 */
export class DataSourceError extends Error {
	constructor(
		readonly code:
			| 'not-configured'
			| 'auth-invalid'
			| 'rate-limited'
			| 'network'
			| 'not-found'
			| 'schema-changed'
			| 'unknown',
		message: string,
		readonly retryable = false,
	) {
		super(message);
		this.name = 'DataSourceError';
	}
}

/** 未配置数据源时的占位实现。 */
export class UnconfiguredDataSource implements DataSource {
	readonly id = 'none';
	readonly displayName = '未配置';

	async authStatus(): Promise<AuthStatus> {
		return {
			configured: false,
			valid: false,
			reason: '尚未配置数据源',
		};
	}

	async shelf(): Promise<ShelfItem[]> {
		throw new DataSourceError('not-configured', '尚未配置数据源，无法读取书架');
	}

	async notebooks(): Promise<Paged<NotebookEntry>> {
		throw new DataSourceError('not-configured', '尚未配置数据源，无法读取笔记概览');
	}

	async book(): Promise<BookPayload> {
		throw new DataSourceError('not-configured', '尚未配置数据源，无法读取书籍');
	}

	async bookMeta(): Promise<BookMeta> {
		throw new DataSourceError('not-configured', '尚未配置数据源，无法读取书籍信息');
	}

	async progress(): Promise<BookProgress> {
		throw new DataSourceError('not-configured', '尚未配置数据源，无法读取阅读进度');
	}

	fingerprintOf(): Fingerprint {
		throw new DataSourceError('not-configured', '尚未配置数据源');
	}
}
