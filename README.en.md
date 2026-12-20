# ReadTrace · 读痕

An Obsidian plugin that turns a WeRead bookshelf export, reading progress, highlights, and personal thoughts into a browsable shelf and reusable Markdown notes.

[简体中文](README.md) · [Export format, Chinese](数据文件格式.md) · [Contributing, Chinese](CONTRIBUTING.md)

ReadTrace is an independent project, not affiliated with Tencent, WeRead, or Obsidian. Version `0.1.0` requires Obsidian `1.9.0` or newer.

## Features

- Cover grid, book spine shelf, and list layouts with search, filters, and sorting.
- Chapter-based highlights and thoughts, rendered with three Markdown templates.
- A sidebar for copying source references, inserting excerpts, starring entries, and creating permanent notes.
- Separate generated book pages and personal reading notes.
- Stable block references derived from upstream IDs, and skipped writes when output is unchanged.
- A generated Obsidian Bases file with views adapted to the installed app version.

## Data source

```text
External exporter → JSON file inside your vault → ReadTrace → Shelf and Markdown notes
```

**The current plugin does not sign in to WeRead, accept API keys, fetch account data, or schedule synchronization. An exporter is not included.** Built-in demo data lets you try the workflow without connecting an account.

For personal data, an external tool must write the [documented format](数据文件格式.md). Arbitrary raw API responses are not supported. Keep shelf entries and notebook details separate so notes from books removed from the shelf are retained.

## Install manually

1. Obtain `main.js`, `manifest.json`, and `styles.css` from the repository root, or build them locally.
2. Place those files in `<your-vault>/.obsidian/plugins/weread-traces/`.
3. Reload Obsidian and enable **读痕 ReadTrace** under Settings → Community plugins. If necessary, enable community plugins first.

Do not copy the source tree or `node_modules` into your plugin folder. When updating, preserve the plugin's existing `data.json` to retain settings and local marks.

## Quick start

1. Open the command palette and run **读痕 ReadTrace: 打开书架**, or click the book icon in the left ribbon.
2. The default source is demo data. Switch between the three shelf layouts and select a book to open its highlights.
3. Use **生成笔记** to generate notes, or **预览变更** to preview the counts first.

If the ribbon is hidden, enable it under Settings → Appearance. The interface is currently in Chinese.

To use personal data:

1. Put a compatible export at `微信读书/weread-export.json` inside your vault.
2. Select **数据文件** in the plugin settings and confirm the relative path.
3. Use **检查** to validate the file, then generate notes.

The [example JSON](examples/weread-export.example.json) contains only fictional records. Use a separate test vault for demos to avoid mixing sample books with personal records. After an external tool updates the JSON, run note generation again; the plugin does not watch for changes or automatically refresh an open shelf.

## Files and editing

| File | Behavior |
| --- | --- |
| `微信读书/<title>.md` | Generated page; overwritten when regenerated |
| `微信读书/<title> - 读书笔记.md` | Personal note; created only when absent, never updated or deleted by the plugin |
| `划线卡片/<excerpt>.md` | New permanent note, created on demand; existing names receive a numeric suffix |
| `微信读书/书架.base` | Regenerated Bases file; copy it before customizing |

**Write your own content in personal notes.** Manual edits and custom properties in generated pages can be overwritten. Detection notices do not block replacement. Preview mode does not write note bodies, but may create a missing target folder.

To insert an excerpt, open the destination Markdown note in editing mode, place the cursor, then click the sidebar's insert button. The plugin resolves the recently active main editor after sidebar focus changes and preserves the editor's cursor or selection. A selection is replaced by the excerpt. If the most recent main page is the shelf, open a note first.

Stars and handled states are stored in the plugin's `data.json`; they are not sent to WeRead. Cross-device availability depends on whether your synchronization tool includes that file.

## Privacy and limitations

- No account credentials or account API calls are used by the plugin; there is no built-in telemetry.
- Remote cover URLs are loaded as images. Opening a reader link navigates to the supplied website.
- Keep personal exports, vaults, and plugin `data.json` out of public repositories.
- Bookmarks are counts only; their text is not part of the export schema.
- No two-way synchronization, automated collection, conflict merging, or version recovery is provided.
- Removed highlights are not automatically archived when a new snapshot replaces the generated page.
- Renamed or moved generated files are not fully tracked and can result in newly created pages.
- The manifest permits mobile loading, but mobile behavior has not been verified on real devices.

## Build and test

Use Node.js **22+**. Install dependencies on the operating system where they will run:

```bash
npm ci
npm run typecheck
npm test
npm run build
```

The build writes `main.js` at the repository root. Install it together with `manifest.json` and `styles.css`. Do not transfer `node_modules` across operating systems: esbuild requires a matching native binary.

For watch mode:

```bash
node esbuild.config.mjs watch
```

The current `npm run dev` performs a one-time production build.

## License

The project code is licensed under the [MIT License](LICENSE). Book covers, trademarks, titles, and third-party book content remain the property of their respective owners and are not licensed by this project's code license.
