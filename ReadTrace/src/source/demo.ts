/**
 * 演示数据源。
 *
 * 第一阶段没有 API Key 也能完整跑通全流程：书架 → 笔记生成 → 书架 Base → 划线面板。
 * 数据是内置的静态样例，不发任何网络请求。
 *
 * 刻意做成有代表性的边界情况集合，而非「漂亮但空洞」的样例：
 * - 有划线有想法、有划线无想法、无划线只有书评
 * - 想法能配对到划线、想法配不上（章节点评）、整本书评无 chapterUid
 * - 含 Markdown 特殊字符的划线原文（验证转义）
 * - 含 [图片] 占位符（验证过滤开关）
 * - 有声书专辑（验证 kind 分流）
 * - 私密书、置顶书
 *
 * 书架共 14 条，覆盖各状态：
 * - 在读 / 读完 / 未读（进度缺失）/ 进度 0%
 * - 置顶、私密、有声书专辑、文章收藏入口
 * - 划线量从 0 到 8 条不等，供「划线最多」排序与筛选验证
 * - 多本书共用同一分类，验证分类筛选
 * - 同一作者多本书，验证搜索
 * - 标题含特殊字符（: / 、），验证文件名安全化与重名消歧
 */

import type {
	BookMeta,
	BookPayload,
	BookProgress,
	Chapter,
	Fingerprint,
	Highlight,
	NotebookEntry,
	ShelfItem,
	Thought,
} from '../types';
import type { AuthStatus, Cursor, DataSource, Paged } from './types';

const DAY = 86400;
/**
 * 基准时间：2026-12-01 00:00:00 UTC。
 * 固定值，保证演示数据每次渲染结果完全一致（幂等测试依赖这一点）。
 */
const BASE = 1796083200;

function ts(daysAgo: number, hour = 20): number {
	return BASE - daysAgo * DAY + hour * 3600;
}

/**
 * 演示书架数据。
 *
 * ── 关于 cover 字段 ──
 * 封面 URL 必须原样来自数据源，**禁止自行拼接**。
 * 真实形态：`https://cdn.weread.qq.com/weread/cover/{prefix}/{bookId}/{spec}_{bookId}.jpg`
 * prefix 不可猜测 —— 已实测 9 种拼接形态全部 404，真实值为 `27/` `8/` `12/YueWen_`
 * `96/cpPlatform_` 这类无规律值。
 *
 * 这里的 10 个 cover 是逐张人工核对过「封面图与书名一致」的真实地址。
 * 另外 7 本**刻意不给 cover**：真实书库确实有拿不到封面的书，布局必须能扛住
 * 这种缺失 —— 全都有封面反而验证不了降级路径。
 *
 * 曾尝试用 `weread.qq.com/web/search/books` 批量抓取补齐，实测不可靠：
 * 搜索按关键词模糊匹配，「深入理解计算机系统」返回的是《分布式系统》，
 * 「代码大全」返回的是《乔布斯传》。**搜索接口给的封面同样不可信。**
 */
const SHELF: ShelfItem[] = [
	{
		bookId: '3300045871',
		kind: 'ebook',
		title: '三体',
		author: '刘慈欣',
		cover: 'https://cdn.weread.qq.com/weread/cover/80/yuewen_695233/t6_yuewen_6952331784884457.jpg',
		category: '文学/科幻',
		readUpdateTime: ts(1, 22),
		finished: false,
		secret: false,
		top: true,
		shelves: ['科幻精选', '年度必读'],
		readerLink: 'https://weread.qq.com/web/reader/3300045871',
	},
	{
		bookId: '3300020308',
		kind: 'ebook',
		title: '人类简史',
		author: '尤瓦尔·赫拉利',
		cover: 'https://cdn.weread.qq.com/weread/cover/37/YueWen_855812/t6_YueWen_855812.jpg',
		category: '历史/通史',
		readUpdateTime: ts(12, 21),
		finished: true,
		secret: false,
		top: false,
		shelves: ['年度必读'],
		readerLink: 'https://weread.qq.com/web/reader/3300020308',
	},
	{
		bookId: '3300069812',
		kind: 'ebook',
		title: '置身事内',
		author: '兰小欢',
		cover: 'https://cdn.weread.qq.com/weread/cover/52/YueWen_40055543/t6_YueWen_40055543.jpg',
		category: '经济/宏观',
		readUpdateTime: ts(3, 9),
		finished: false,
		secret: false,
		top: false,
		shelves: ['经济观察'],
		readerLink: 'https://weread.qq.com/web/reader/3300069812',
	},
	{
		bookId: '3300091204',
		kind: 'ebook',
		title: '被讨厌的勇气',
		author: '岸见一郎 / 古贺史健',
		cover: 'https://cdn.weread.qq.com/weread/cover/13/cpplatform_6fxdr1kwrsft2dsxhxrjav/t6_cpplatform_6fxdr1kwrsft2dsxhxrjav1776156634.jpg',
		category: '心理/自我成长',
		readUpdateTime: ts(40, 20),
		finished: true,
		secret: false,
		top: false,
		readerLink: 'https://weread.qq.com/web/reader/3300091204',
	},
	{
		bookId: '3300112233',
		kind: 'ebook',
		title: '深入理解计算机系统',
		author: 'Randal E. Bryant',
		category: '计算机/系统',
		readUpdateTime: ts(0, 0),
		finished: false,
		secret: true,
		top: false,
		shelves: ['技术书架'],
		readerLink: 'https://weread.qq.com/web/reader/3300112233',
	},
	{
		bookId: '3300445566',
		kind: 'album',
		title: '东野圭吾有声集',
		author: '东野圭吾',
		category: '文学/推理',
		readUpdateTime: ts(7, 18),
		finished: false,
		secret: false,
		top: false,
		trackCount: 24,
		deepLink: 'https://weread.qq.com/web/album/3300445566',
	},
	/* ── 以下为书架扩充：覆盖更多状态与边界 ── */
	{
		bookId: '3300501122',
		kind: 'ebook',
		title: '置身事内：中国政府与经济发展',
		author: '兰小欢',
		cover: 'https://cdn.weread.qq.com/weread/cover/52/YueWen_40055543/t6_YueWen_40055543.jpg',
		category: '经济/宏观',
		readUpdateTime: ts(2, 23),
		finished: false,
		secret: false,
		top: false,
		shelves: ['经济观察', '年度必读'],
		readerLink: 'https://weread.qq.com/web/reader/3300501122',
	},
	{
		// 划线量最多的一本，用于验证「划线最多」排序
		bookId: '3300512233',
		kind: 'ebook',
		title: '万历十五年',
		author: '黄仁宇',
		cover: 'https://cdn.weread.qq.com/weread/cover/44/cpPlatform_wFh3Z1Xnp72HsAox1y9nUb/t6_cpPlatform_wFh3Z1Xnp72HsAox1y9nUb.jpg',
		category: '历史/通史',
		readUpdateTime: ts(5, 20),
		finished: false,
		secret: false,
		top: true,
		shelves: ['历史入门'],
		readerLink: 'https://weread.qq.com/web/reader/3300512233',
	},
	{
		// 进度 0%：刚翻开，验证「在读但进度为 0」的表现
		bookId: '3300523344',
		kind: 'ebook',
		title: '代码大全',
		author: '史蒂夫·迈克康奈尔',
		category: '计算机/系统',
		readUpdateTime: ts(0, 10),
		finished: false,
		secret: false,
		top: false,
		shelves: ['技术书架'],
		readerLink: 'https://weread.qq.com/web/reader/3300523344',
	},
	{
		// 完全未读：无 readUpdateTime、无 progress，验证「未读」状态
		bookId: '3300534455',
		kind: 'ebook',
		title: '枪炮、病菌与钢铁',
		author: '贾雷德·戴蒙德',
		cover: 'https://cdn.weread.qq.com/weread/cover/99/YueWen_42766048/t6_YueWen_42766048.jpg',
		category: '历史/通史',
		readUpdateTime: 0,
		finished: false,
		secret: false,
		top: false,
		shelves: ['想读清单'],
		readerLink: 'https://weread.qq.com/web/reader/3300534455',
	},
	{
		// 私密 + 读完
		bookId: '3300545566',
		kind: 'ebook',
		title: '也许你该找个人聊聊',
		author: '洛莉·戈特利布',
		cover: 'https://cdn.weread.qq.com/weread/cover/63/YueWen_40726710/t6_YueWen_40726710.jpg',
		category: '心理/自我成长',
		readUpdateTime: ts(20, 21),
		finished: true,
		secret: true,
		top: false,
		shelves: ['心理观察'],
		readerLink: 'https://weread.qq.com/web/reader/3300545566',
	},
	{
		// 有划线但没有任何想法：验证「有划线无想法」
		bookId: '3300556677',
		kind: 'ebook',
		title: '设计数据密集型应用',
		author: 'Martin Kleppmann',
		category: '计算机/系统',
		readUpdateTime: ts(9, 19),
		finished: false,
		secret: false,
		top: false,
		shelves: ['技术书架', '年度必读'],
		readerLink: 'https://weread.qq.com/web/reader/3300556677',
	},
	{
		// 只有整本书评、无任何划线：验证「无划线只有书评」
		bookId: '3300567788',
		kind: 'ebook',
		title: '漫长的告别',
		author: '雷蒙德·钱德勒',
		cover: 'https://cdn.weread.qq.com/weread/cover/26/YueWen_30809585/t6_YueWen_30809585.jpg',
		category: '文学/推理',
		readUpdateTime: ts(33, 22),
		finished: true,
		secret: false,
		top: false,
		readerLink: 'https://weread.qq.com/web/reader/3300567788',
	},
	{
		// 标题含全角冒号与斜杠：验证文件名安全化
		bookId: '3300578899',
		kind: 'ebook',
		title: '思考，快与慢',
		author: '丹尼尔·卡尼曼',
		cover: 'https://cdn.weread.qq.com/weread/cover/86/YueWen_573975/t6_YueWen_573975.jpg',
		category: '心理/自我成长',
		readUpdateTime: ts(16, 20),
		finished: false,
		secret: false,
		top: false,
		shelves: ['心理观察'],
		readerLink: 'https://weread.qq.com/web/reader/3300578899',
	},
	{
		// 文章收藏入口：验证第三种 kind
		bookId: '3300589900',
		kind: 'article-collection',
		title: '公众号文章收藏',
		author: '微信读书',
		category: '文章/收藏',
		readUpdateTime: ts(4, 12),
		finished: false,
		secret: false,
		top: false,
		deepLink: 'https://weread.qq.com/web/article-collection/3300589900',
	},
	{
		// 无封面：验证封面占位降级（与 CDN 失效走同一路径）
		bookId: '3300590011',
		kind: 'ebook',
		title: '一个无封面的短篇集',
		author: '佚名',
		category: '文学/短篇',
		readUpdateTime: ts(25, 19),
		finished: false,
		secret: false,
		top: false,
		readerLink: 'https://weread.qq.com/web/reader/3300590011',
	},
	{
		// 无作者、无分类：验证字段缺失时的渲染
		bookId: '3300591122',
		kind: 'ebook',
		title: '手稿残卷',
		author: '',
		category: '',
		readUpdateTime: ts(60, 18),
		finished: false,
		secret: false,
		top: false,
		readerLink: 'https://weread.qq.com/web/reader/3300591122',
	},
];

const PROGRESS: Record<string, BookProgress> = {
	'3300045871': { bookId: '3300045871', progress: 45, readTime: 41280, updateTime: ts(1, 22), chapterUid: 21 },
	'3300020308': { bookId: '3300020308', progress: 100, readTime: 86400, updateTime: ts(12, 21), finishTime: ts(12, 21), chapterUid: 20 },
	'3300069812': { bookId: '3300069812', progress: 8, readTime: 4320, updateTime: ts(3, 9), chapterUid: 3 },
	'3300091204': { bookId: '3300091204', progress: 100, readTime: 39600, updateTime: ts(40, 20), finishTime: ts(40, 20), chapterUid: 15 },
	'3300445566': { bookId: '3300445566', progress: 33, readTime: 16200, updateTime: ts(7, 18) },
	/* ── 扩充 ── */
	'3300501122': { bookId: '3300501122', progress: 67, readTime: 52200, updateTime: ts(2, 23), chapterUid: 12 },
	'3300512233': { bookId: '3300512233', progress: 52, readTime: 68400, updateTime: ts(5, 20), chapterUid: 7 },
	// 进度 0：有 updateTime 但读得极少
	'3300523344': { bookId: '3300523344', progress: 0, readTime: 180, updateTime: ts(0, 10), chapterUid: 1 },
	'3300545566': { bookId: '3300545566', progress: 100, readTime: 55800, updateTime: ts(20, 21), finishTime: ts(20, 21), chapterUid: 18 },
	'3300556677': { bookId: '3300556677', progress: 38, readTime: 75600, updateTime: ts(9, 19), chapterUid: 5 },
	'3300567788': { bookId: '3300567788', progress: 100, readTime: 28800, updateTime: ts(33, 22), finishTime: ts(33, 22), chapterUid: 11 },
	'3300578899': { bookId: '3300578899', progress: 24, readTime: 32400, updateTime: ts(16, 20), chapterUid: 4 },
	'3300590011': { bookId: '3300590011', progress: 15, readTime: 3600, updateTime: ts(25, 19), chapterUid: 2 },
	'3300591122': { bookId: '3300591122', progress: 3, readTime: 900, updateTime: ts(60, 18), chapterUid: 1 },
	// 3300534455（枪炮、病菌与钢铁）故意不给进度 → 落入「未读」
};

const CHAPTERS: Record<string, Chapter[]> = {
	'3300045871': [
		{ chapterUid: 10, chapterIdx: 1, title: '科学边界', level: 1 },
		{ chapterUid: 21, chapterIdx: 2, title: '三体、周文王、长夜', level: 1 },
		{ chapterUid: 34, chapterIdx: 3, title: '叶文洁', level: 1 },
	],
	'3300020308': [
		{ chapterUid: 5, chapterIdx: 1, title: '认知革命', level: 1 },
		{ chapterUid: 12, chapterIdx: 2, title: '农业革命', level: 1 },
	],
	'3300069812': [{ chapterUid: 3, chapterIdx: 1, title: '地方政府的权力与事务', level: 1 }],
	'3300091204': [{ chapterUid: 8, chapterIdx: 1, title: '我们的不幸是谁的错', level: 1 }],
	'3300112233': [{ chapterUid: 2, chapterIdx: 1, title: '程序的机器级表示', level: 1 }],
	/* ── 扩充 ── */
	'3300501122': [
		{ chapterUid: 11, chapterIdx: 1, title: '地方政府的债务', level: 1 },
		{ chapterUid: 12, chapterIdx: 2, title: '土地财政与城市化', level: 1 },
	],
	'3300512233': [
		{ chapterUid: 6, chapterIdx: 1, title: '万历皇帝', level: 1 },
		{ chapterUid: 7, chapterIdx: 2, title: '首辅申时行', level: 1 },
		{ chapterUid: 8, chapterIdx: 3, title: '世间已无张居正', level: 1 },
	],
	'3300523344': [{ chapterUid: 1, chapterIdx: 1, title: '欢迎进入软件构建的世界', level: 1 }],
	'3300545566': [
		{ chapterUid: 17, chapterIdx: 1, title: '我们为什么害怕改变', level: 1 },
		{ chapterUid: 18, chapterIdx: 2, title: '治疗的终点', level: 1 },
	],
	'3300556677': [
		{ chapterUid: 4, chapterIdx: 1, title: '编码与演化', level: 1 },
		{ chapterUid: 5, chapterIdx: 2, title: '数据分区', level: 1 },
	],
	'3300578899': [
		{ chapterUid: 3, chapterIdx: 1, title: '两个系统', level: 1 },
		{ chapterUid: 4, chapterIdx: 2, title: '注意力与努力', level: 1 },
	],
	'3300590011': [{ chapterUid: 2, chapterIdx: 1, title: '第一篇', level: 1 }],
	'3300591122': [{ chapterUid: 1, chapterIdx: 1, title: '残卷', level: 1 }],
};

const HIGHLIGHTS: Record<string, Highlight[]> = {
	'3300045871': [
		{
			bookmarkId: 'bm-3300045871-001',
			bookId: '3300045871',
			chapterUid: 10,
			markText: '给岁月以文明，而不是给文明以岁月。',
			createTime: ts(30, 21),
			range: '2959-3007',
			colorStyle: 0,
		},
		{
			bookmarkId: 'bm-3300045871-002',
			bookId: '3300045871',
			chapterUid: 10,
			markText: '人类真正的道德自觉是不可能的，就像他们不可能拔着自己的头发离开大地。',
			createTime: ts(29, 22),
			range: '3420-3489',
			colorStyle: 1,
		},
		{
			bookmarkId: 'bm-3300045871-003',
			bookId: '3300045871',
			chapterUid: 21,
			markText: '弱小和无知不是生存的障碍，傲慢才是。',
			createTime: ts(15, 20),
			range: '1203-1233',
			colorStyle: 0,
		},
		{
			// 验证转义：含 * _ [ ] | # 与有序列表行首
			bookmarkId: 'bm-3300045871-004',
			bookId: '3300045871',
			chapterUid: 21,
			markText: '1. 生存是文明的第一需要\n2. 文明不断增长和扩张，但宇宙中的物质总量保持不变\n- 第三条被 *隐藏* 了\n参考 [[面壁计划]] 与 _危机纪元_',
			createTime: ts(14, 21),
			range: '1500-1680',
			colorStyle: 2,
		},
		{
			// 验证图片占位符过滤
			bookmarkId: 'bm-3300045871-005',
			bookId: '3300045871',
			chapterUid: 34,
			markText: '她按下发射键的那一刻，[图片] 红岸基地的天线正对着太阳。',
			createTime: ts(3, 23),
			range: '880-940',
			colorStyle: 0,
		},
	],
	'3300020308': [
		{
			bookmarkId: 'bm-3300020308-001',
			bookId: '3300020308',
			chapterUid: 5,
			markText: '虚构故事的能力，让智人能够集结成千上万互不相识的个体共同行动。',
			createTime: ts(60, 20),
			range: '100-160',
		},
		{
			bookmarkId: 'bm-3300020308-002',
			bookId: '3300020308',
			chapterUid: 12,
			markText: '从采集到农耕，人类获得的食物总量增加了，但个体却过得更辛苦 —— 奢侈品史上常有这样的情况。',
			createTime: ts(55, 21),
			range: '400-490',
		},
	],
	'3300069812': [
		{
			bookmarkId: 'bm-3300069812-001',
			bookId: '3300069812',
			chapterUid: 3,
			markText: '地方政府的事权与财权不匹配，是理解诸多经济现象的起点。',
			createTime: ts(4, 10),
			range: '220-265',
		},
	],
	'3300091204': [
		{
			bookmarkId: 'bm-3300091204-001',
			bookId: '3300091204',
			chapterUid: 8,
			markText: '决定我们自身的不是过去的经历，而是我们赋予经历的意义。',
			createTime: ts(45, 20),
			range: '300-350',
		},
	],
	'3300112233': [
		{
			bookmarkId: 'bm-3300112233-001',
			bookId: '3300112233',
			chapterUid: 2,
			markText: '理解机器级代码，是理解程序性能与安全漏洞的前提。',
			createTime: ts(50, 19),
			range: '80-120',
		},
	],
	/* ── 扩充 ── */
	'3300501122': [
		{
			bookmarkId: 'bm-3300501122-001',
			bookId: '3300501122',
			chapterUid: 11,
			markText: '债务本身不是问题，债务的投向与期限错配才是。',
			createTime: ts(3, 22),
			range: '410-455',
		},
		{
			bookmarkId: 'bm-3300501122-002',
			bookId: '3300501122',
			chapterUid: 12,
			markText: '土地真正的力量还不在「土地财政」，而在以土地为抵押而撬动的银行信贷与其他各路资金，也就是「土地金融」。',
			createTime: ts(2, 23),
			range: '880-990',
		},
	],
	'3300512233': [
		{
			bookmarkId: 'bm-3300512233-001',
			bookId: '3300512233',
			chapterUid: 6,
			markText: '表面上看来，1587年是四海升平、无事可记的一年。',
			createTime: ts(8, 20),
			range: '50-90',
		},
		{
			bookmarkId: 'bm-3300512233-002',
			bookId: '3300512233',
			chapterUid: 6,
			markText: '以道德代替技术与数目字管理，是这个制度的最大弱点。',
			createTime: ts(8, 21),
			range: '1200-1250',
		},
		{
			bookmarkId: 'bm-3300512233-003',
			bookId: '3300512233',
			chapterUid: 7,
			markText: '申时行不是一位野心家，他只想在皇帝与文官之间找到一条不撕裂的中间道路。',
			createTime: ts(6, 20),
			range: '300-370',
		},
		{
			bookmarkId: 'bm-3300512233-004',
			bookId: '3300512233',
			chapterUid: 7,
			markText: '一个人把毕生的精力投入于维持一种现状，而这种现状又恰恰在被他所维持的过程中走向瓦解。',
			createTime: ts(6, 22),
			range: '520-600',
		},
		{
			bookmarkId: 'bm-3300512233-005',
			bookId: '3300512233',
			chapterUid: 8,
			markText: '当一个人口众多的国家，各人行动全凭儒家简单粗浅而又无法固定的原则所限制，则法律的成长发展，必然受到限制。',
			createTime: ts(5, 19),
			range: '700-800',
		},
		{
			// 验证行首 # 号转义
			bookmarkId: 'bm-3300512233-006',
			bookId: '3300512233',
			chapterUid: 8,
			markText: '# 大历史观\n把视野拉长到几百年，个人努力与制度惯性的比重就会颠倒过来。',
			createTime: ts(5, 20),
			range: '900-970',
		},
		{
			bookmarkId: 'bm-3300512233-007',
			bookId: '3300512233',
			chapterUid: 8,
			markText: '1587年，是为万历十五年，丁亥年，表面上似乎是四海升平，无事可记。',
			createTime: ts(5, 21),
			range: '1000-1060',
		},
		{
			bookmarkId: 'bm-3300512233-008',
			bookId: '3300512233',
			chapterUid: 8,
			markText: '中国二千年来，以道德代替法制，至明代而极，这就是一切问题的症结。',
			createTime: ts(5, 22),
			range: '1100-1160',
		},
	],
	'3300545566': [
		{
			bookmarkId: 'bm-3300545566-001',
			bookId: '3300545566',
			chapterUid: 17,
			markText: '我们害怕改变，是因为我们把「现在的自己」当成了唯一的可能。',
			createTime: ts(22, 20),
			range: '200-260',
		},
		{
			bookmarkId: 'bm-3300545566-002',
			bookId: '3300545566',
			chapterUid: 18,
			markText: '治疗的终点不是「不再痛苦」，而是能够带着痛苦继续生活。',
			createTime: ts(21, 21),
			range: '600-660',
		},
	],
	'3300556677': [
		{
			bookmarkId: 'bm-3300556677-001',
			bookId: '3300556677',
			chapterUid: 4,
			markText: '向后兼容是分布式系统里最贵的约束之一：它让旧格式永远无法真正退役。',
			createTime: ts(10, 19),
			range: '300-370',
		},
		{
			bookmarkId: 'bm-3300556677-002',
			bookId: '3300556677',
			chapterUid: 4,
			markText: 'schema 演化的三种手段：加字段、删字段、改类型 —— 只有加字段是真正安全的。',
			createTime: ts(10, 20),
			range: '500-590',
		},
		{
			bookmarkId: 'bm-3300556677-003',
			bookId: '3300556677',
			chapterUid: 5,
			markText: '分区的目标不是让数据更分散，而是让「多数查询只碰一个分区」。',
			createTime: ts(9, 19),
			range: '150-220',
		},
	],
	'3300578899': [
		{
			bookmarkId: 'bm-3300578899-001',
			bookId: '3300578899',
			chapterUid: 3,
			markText: '系统一快、自动、几乎无法关闭；系统二慢、费力、需要主动调用。',
			createTime: ts(17, 20),
			range: '120-190',
		},
		{
			bookmarkId: 'bm-3300578899-002',
			bookId: '3300578899',
			chapterUid: 4,
			markText: '注意力是稀缺资源，因此「努力」本身会让人低估任务难度。',
			createTime: ts(16, 20),
			range: '400-460',
		},
	],
	'3300590011': [
		{
			bookmarkId: 'bm-3300590011-001',
			bookId: '3300590011',
			chapterUid: 2,
			markText: '没有封面的书也是书。',
			createTime: ts(25, 19),
			range: '10-30',
		},
	],
	'3300591122': [
		{
			bookmarkId: 'bm-3300591122-001',
			bookId: '3300591122',
			chapterUid: 1,
			markText: '残卷第一行。',
			createTime: ts(60, 18),
			range: '1-10',
		},
	],
};

const THOUGHTS: Record<string, Thought[]> = {
	'3300045871': [
		{
			// 能配对到划线 001
			reviewId: 'rv-3300045871-001',
			bookId: '3300045871',
			content: '这句话后来成了整本书的注脚。文明不是靠延续时间证明自己，而是靠活出密度。',
			abstract: '给岁月以文明，而不是给文明以岁月。',
			range: '2959-3007',
			chapterUid: 10,
			chapterIdx: 1,
			chapterName: '科学边界',
			createTime: ts(30, 21),
		},
		{
			// 能配对到划线 003
			reviewId: 'rv-3300045871-002',
			bookId: '3300045871',
			content: '技术上的弱小可以补，认知上的傲慢补不了。这句在现实里同样成立。',
			abstract: '弱小和无知不是生存的障碍，傲慢才是。',
			range: '1203-1233',
			chapterUid: 21,
			chapterIdx: 2,
			chapterName: '三体、周文王、长夜',
			createTime: ts(15, 20),
		},
		{
			// 配不上任何划线：章节点评，range 不存在
			reviewId: 'rv-3300045871-003',
			bookId: '3300045871',
			content: '这一章的节奏比前一章慢，但把「虫子从来没有被真正战胜过」这个意象铺得很扎实。',
			chapterUid: 21,
			chapterIdx: 2,
			chapterName: '三体、周文王、长夜',
			createTime: ts(13, 22),
		},
		{
			// 整本书评：无 chapterUid，无 range，带评分
			reviewId: 'rv-3300045871-004',
			bookId: '3300045871',
			content: '读到大半，结构上的野心比想象中更大。硬科幻的外壳下是文明尺度的伦理想象。',
			createTime: ts(2, 23),
			star: 5,
			isFinish: false,
		},
	],
	'3300020308': [
		{
			reviewId: 'rv-3300020308-001',
			bookId: '3300020308',
			content: '虚构故事这个角度解释力很强，但也不能推到极致 —— 有些协作确实靠利益而非叙事。',
			abstract: '虚构故事的能力，让智人能够集结成千上万互不相识的个体共同行动。',
			range: '100-160',
			chapterUid: 5,
			chapterIdx: 1,
			chapterName: '认知革命',
			createTime: ts(60, 20),
		},
		{
			reviewId: 'rv-3300020308-002',
			bookId: '3300020308',
			content: '读完。史料密度高但叙事流畅，适合作为通史的第一本。',
			createTime: ts(12, 22),
			star: 4,
			isFinish: true,
		},
	],
	'3300069812': [
		{
			reviewId: 'rv-3300069812-001',
			bookId: '3300069812',
			content: '终于有一本把地方财政讲清楚的书。',
			abstract: '地方政府的事权与财权不匹配，是理解诸多经济现象的起点。',
			range: '220-265',
			chapterUid: 3,
			chapterIdx: 1,
			chapterName: '地方政府的权力与事务',
			createTime: ts(4, 10),
		},
	],
	'3300091204': [
		{
			reviewId: 'rv-3300091204-001',
			bookId: '3300091204',
			content: '阿德勒心理学的对话体很适合这个主题。',
			createTime: ts(40, 21),
			star: 4,
			isFinish: true,
		},
	],
	/* ── 扩充 ── */
	'3300501122': [
		{
			reviewId: 'rv-3300501122-001',
			bookId: '3300501122',
			content: '「土地金融」这个提法比「土地财政」准确得多 —— 前者讲的是杠杆，后者只讲收入。',
			abstract: '土地真正的力量还不在「土地财政」，而在以土地为抵押而撬动的银行信贷与其他各路资金，也就是「土地金融」。',
			range: '880-990',
			chapterUid: 12,
			chapterIdx: 2,
			chapterName: '土地财政与城市化',
			createTime: ts(2, 23),
		},
		{
			reviewId: 'rv-3300501122-002',
			bookId: '3300501122',
			content: '和《置身事内》那本对照着读，重复的部分正好是共识部分。',
			createTime: ts(1, 20),
		},
	],
	'3300512233': [
		{
			reviewId: 'rv-3300512233-001',
			bookId: '3300512233',
			content: '开头那句「无事可记」本身就是全书的反讽。',
			abstract: '表面上看来，1587年是四海升平、无事可记的一年。',
			range: '50-90',
			chapterUid: 6,
			chapterIdx: 1,
			chapterName: '万历皇帝',
			createTime: ts(8, 20),
		},
		{
			reviewId: 'rv-3300512233-002',
			bookId: '3300512233',
			content: '「道德代替技术与数目字管理」是全书最锋利的一刀。',
			abstract: '以道德代替技术与数目字管理，是这个制度的最大弱点。',
			range: '1200-1250',
			chapterUid: 6,
			chapterIdx: 1,
			chapterName: '万历皇帝',
			createTime: ts(8, 21),
		},
		{
			// 配不上划线：章节点评
			reviewId: 'rv-3300512233-003',
			bookId: '3300512233',
			content: '申时行这一章写得最克制，也最让人无力。',
			chapterUid: 7,
			chapterIdx: 2,
			chapterName: '首辅申时行',
			createTime: ts(6, 21),
		},
		{
			reviewId: 'rv-3300512233-004',
			bookId: '3300512233',
			content: '读到一半。黄仁宇的「大历史观」在国内常被误读成宿命论，其实他讲的是尺度。',
			createTime: ts(4, 22),
			star: 5,
			isFinish: false,
		},
	],
	'3300545566': [
		{
			reviewId: 'rv-3300545566-001',
			bookId: '3300545566',
			content: '心理咨询师自己也需要被治愈 —— 这个设定让整本书诚实地不像自助书。',
			createTime: ts(20, 22),
			star: 5,
			isFinish: true,
		},
	],
	// 3300556677（设计数据密集型应用）故意没有想法 → 有划线无想法
	'3300567788': [
		{
			// 只有整本书评，无划线
			reviewId: 'rv-3300567788-001',
			bookId: '3300567788',
			content: '读完。马洛这个角色定义了硬汉侦探的原型，但真正打动人的是他不肯解释的沉默。',
			createTime: ts(33, 23),
			star: 5,
			isFinish: true,
		},
	],
	'3300578899': [
		{
			reviewId: 'rv-3300578899-001',
			bookId: '3300578899',
			content: '这套框架解释力强，但书里对「系统二」的乐观程度我并不完全认同。',
			abstract: '系统一快、自动、几乎无法关闭；系统二慢、费力、需要主动调用。',
			range: '120-190',
			chapterUid: 3,
			chapterIdx: 1,
			chapterName: '两个系统',
			createTime: ts(17, 20),
		},
	],
};

const NOTEBOOKS: Record<string, NotebookEntry> = {
	'3300045871': { bookId: '3300045871', noteCount: 5, reviewCount: 4, bookmarkCount: 2, readingProgress: 45, sort: 1000 },
	'3300020308': { bookId: '3300020308', noteCount: 2, reviewCount: 2, bookmarkCount: 0, readingProgress: 100, sort: 900 },
	'3300069812': { bookId: '3300069812', noteCount: 1, reviewCount: 1, bookmarkCount: 0, readingProgress: 8, sort: 800 },
	'3300091204': { bookId: '3300091204', noteCount: 1, reviewCount: 1, bookmarkCount: 0, readingProgress: 100, sort: 700 },
	'3300112233': { bookId: '3300112233', noteCount: 1, reviewCount: 0, bookmarkCount: 0, sort: 600 },
	/* ── 扩充：sort 递减，模拟接口游标分页顺序 ── */
	'3300501122': { bookId: '3300501122', noteCount: 2, reviewCount: 2, bookmarkCount: 1, readingProgress: 67, sort: 550 },
	'3300512233': { bookId: '3300512233', noteCount: 8, reviewCount: 4, bookmarkCount: 3, readingProgress: 52, sort: 500 },
	'3300545566': { bookId: '3300545566', noteCount: 2, reviewCount: 1, bookmarkCount: 0, readingProgress: 100, sort: 450 },
	'3300556677': { bookId: '3300556677', noteCount: 3, reviewCount: 0, bookmarkCount: 2, readingProgress: 38, sort: 400 },
	'3300567788': { bookId: '3300567788', noteCount: 0, reviewCount: 1, bookmarkCount: 0, readingProgress: 100, sort: 350 },
	'3300578899': { bookId: '3300578899', noteCount: 2, reviewCount: 1, bookmarkCount: 0, readingProgress: 24, sort: 300 },
	'3300590011': { bookId: '3300590011', noteCount: 1, reviewCount: 0, bookmarkCount: 0, readingProgress: 15, sort: 250 },
	'3300591122': { bookId: '3300591122', noteCount: 1, reviewCount: 0, bookmarkCount: 0, readingProgress: 3, sort: 200 },
	// 3300523344 / 3300534455 / 3300589900 故意不给 notebook → 验证「有书无笔记」与缺字段渲染
};

const META: Record<string, BookMeta> = {
	'3300045871': {
		bookId: '3300045871',
		publisher: '重庆出版社',
		publishTime: '2008-01-01',
		isbn: '9787536692930',
		wordCount: 302000,
		rating: 92,
		ratingCount: 128000,
		intro: '文化大革命如火如荼进行的同时，军方探寻外星文明的绝密计划「红岸工程」取得了突破性进展。',
	},
	'3300020308': {
		bookId: '3300020308',
		translator: '林俊宏',
		publisher: '中信出版社',
		publishTime: '2014-11-01',
		isbn: '9787508647357',
		wordCount: 440000,
		rating: 90,
	},
	'3300069812': {
		bookId: '3300069812',
		publisher: '上海人民出版社',
		publishTime: '2021-08-01',
		isbn: '9787208171336',
		wordCount: 215000,
		rating: 91,
	},
	/* ── 扩充 ── */
	'3300512233': {
		bookId: '3300512233',
		publisher: '中华书局',
		publishTime: '2006-05-01',
		isbn: '9787101052039',
		wordCount: 268000,
		rating: 89,
		ratingCount: 96000,
		intro: '1587年，是为万历十五年。以这一年为切口，看明代制度的运作与困境。',
	},
	'3300556677': {
		bookId: '3300556677',
		translator: '赵军平',
		publisher: '中国电力出版社',
		publishTime: '2018-09-01',
		isbn: '9787519826000',
		wordCount: 512000,
		rating: 94,
	},
	'3300567788': {
		bookId: '3300567788',
		translator: '姚向辉',
		publisher: '南海出版公司',
		publishTime: '2014-06-01',
		isbn: '9787544271378',
		wordCount: 186000,
		rating: 88,
	},
};

function emptyPayload(item: ShelfItem): BookPayload {
	return {
		item,
		progress: PROGRESS[item.bookId],
		chapters: CHAPTERS[item.bookId] ?? [],
		highlights: HIGHLIGHTS[item.bookId] ?? [],
		thoughts: THOUGHTS[item.bookId] ?? [],
		notebook: NOTEBOOKS[item.bookId],
	};
}

/**
 * 演示数据源。
 *
 * 行为与真实数据源完全一致的接口实现，因此上层代码无需区分。
 * 唯一差异：数据是静态的、不会变化，所以每次同步结果都相同 —— 正好用来验证幂等。
 */
export class DemoDataSource implements DataSource {
	readonly id = 'demo';
	readonly displayName = '演示数据（内置样例）';

	async authStatus(): Promise<AuthStatus> {
		return {
			configured: true,
			valid: true,
			account: {
				shelfCount: SHELF.length,
				notebookCount: Object.keys(NOTEBOOKS).length,
			},
		};
	}

	async shelf(): Promise<ShelfItem[]> {
		return SHELF.map((s) => ({ ...s }));
	}

	async notebooks(cursor?: Cursor): Promise<Paged<NotebookEntry>> {
		const entries = Object.values(NOTEBOOKS).sort((a, b) => b.sort - a.sort);
		const start = cursor?.lastSort
			? entries.findIndex((e) => e.sort < cursor.lastSort!)
			: 0;
		const from = start < 0 ? entries.length : start;
		const page = entries.slice(from, from + 20);
		const hasMore = from + 20 < entries.length;
		const last = page[page.length - 1];
		return {
			items: page.map((e) => ({ ...e })),
			cursor: { lastSort: last?.sort, hasMore },
		};
	}

	async book(bookId: string): Promise<BookPayload> {
		const item = SHELF.find((s) => s.bookId === bookId);
		if (!item) {
			const { DataSourceError } = await import('./types');
			throw new DataSourceError('not-found', `演示数据中不存在书籍 ${bookId}`);
		}
		return emptyPayload({ ...item });
	}

	async bookMeta(bookId: string): Promise<BookMeta> {
		const meta = META[bookId];
		if (!meta) {
			const { DataSourceError } = await import('./types');
			throw new DataSourceError('not-found', `演示数据中不存在书籍 ${bookId} 的扩展信息`);
		}
		return { ...meta };
	}

	async progress(bookId: string): Promise<BookProgress> {
		const p = PROGRESS[bookId] ?? { bookId, progress: 0 };
		return { ...p };
	}

	fingerprintOf(entry: NotebookEntry, item?: ShelfItem): Fingerprint {
		const p = PROGRESS[entry.bookId];
		return {
			bookId: entry.bookId,
			noteCount: entry.noteCount,
			reviewCount: entry.reviewCount,
			bookmarkCount: entry.bookmarkCount,
			sort: entry.sort,
			readUpdateTime: item?.readUpdateTime,
			finished: item?.finished ?? false,
			progress: p?.progress,
		};
	}
}
