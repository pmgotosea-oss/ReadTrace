# 开发与贡献

## 准备环境

使用 Node.js 22 或更高版本。在当前系统执行以下命令，不要从其他操作系统复制 `node_modules`：

```bash
npm ci
npm run typecheck
npm test
npm run build
```

监听构建使用 `node esbuild.config.mjs watch`。日常调试建议使用独立测试库，再将 `main.js`、`manifest.json`、`styles.css` 复制到该库的 `.obsidian/plugins/weread-traces/`，重新加载 Obsidian。

## 模块分工

| 路径 | 职责 |
| --- | --- |
| `src/main.ts` | 插件生命周期、命令、数据源切换和生成流程 |
| `src/settings.ts`、`src/settingTab.ts` | 设置默认值、迁移和设置界面 |
| `src/source/` | 数据源接口、JSON 校验、演示数据 |
| `src/render/` | 确定性的 Markdown 渲染、引用、卡片和查询模型 |
| `src/vault/` | 写入决策、Base 文件、本地收藏和处理标记 |
| `src/view/` | 书架和划线面板 |
| `tests/` | 纯逻辑与内存文件系统测试，以及 Obsidian 替身测试 |

## 修改时保持的约束

1. 保留上游 `bookmarkId` 和 `reviewId`，不要在导入过程中重新编号或截断。公开样例与测试必须使用虚构 ID。
2. 不更改已有块 ID 的生成规则，否则会破坏用户笔记里的引用。
3. 渲染结果不包含随机数或当前时间；相同输入应产生相同内容，避免不必要写入。
4. 已存在的个人读书笔记文件不修改、不删除；永久笔记重名时另建文件。
5. 生成页目前整页覆盖，不要在文档或界面中承诺自动合并手写内容。
6. 侧边栏插入功能要验证焦点切换、分栏、选区、关闭目标笔记和阅读模式，不能只测试编辑器正好处于活动状态的情况。
7. 调整导出格式时，同步修改 `数据文件格式.md`、样例及对应测试。格式不兼容时更新协议版本。
8. 不把账号连接、凭据或真实个人导出混入插件设置和测试夹具。

## 提交问题

在仓库 Issues 中说明 Obsidian 版本、系统、数据来源、复现步骤和预期结果。截图请隐藏昵称、私密书架和私人想法。

如果需要数据复现，用最小虚构样例替代个人 JSON；不要上传 API Key、Cookie、用户 ID、原始接口响应、完整笔记库或插件 `data.json`。

## 提交修改

PR 说明应包含具体问题、修改后的行为和验证结果。针对行为问题补充能复现问题的回归测试。涉及书架布局、交互或移动端表现时，注明实际人工验证的平台；仅通过 Node 测试不代表完成 Obsidian 界面验证。

## 发布文件

仓库保留源码、测试、说明文档、锁文件和三个插件安装文件。发布前执行完整测试和生产构建，再从同一份产物制作安装包。

安装包只需要：

```text
main.js
manifest.json
styles.css
```

如提高最低 Obsidian 版本，同步检查 `manifest.json` 和 `versions.json`。后者按「插件版本 → 最低 Obsidian 版本」保存映射。公开源码不等同于加入 Obsidian 社区插件目录；本项目的 README 当前使用手动安装流程。
