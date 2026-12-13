<p align="center">
  <img src="icon.svg" width="72" height="72" alt="Study Tree" />
</p>

<h1 align="center">Study Tree</h1>

<p align="center"><strong>Turn linear DeepSeek Harness sessions into trees and build Knowledge Maps and Code Maps.</strong></p>

<p align="center">
  <a href="https://awesome-dsh-plugin.com/p/sunmingqi-1/dsh-tree/"><img src="https://img.shields.io/badge/DSH-Plugin_Marketplace-4F64AD?style=flat-square" alt="DSH Plugin Marketplace" /></a>
  <a href="https://github.com/sunmingqi-1/dsh-tree/stargazers"><img src="https://img.shields.io/github/stars/sunmingqi-1/dsh-tree?style=flat-square&amp;logo=github&amp;color=B58138" alt="GitHub stars" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-2F8069?style=flat-square" alt="MIT License" /></a>
</p>

<p align="center">
  <a href="README.zh.md">简体中文</a> · English · <a href="#install">📦 Install</a>
</p>

## 🎬 Demo

https://github.com/user-attachments/assets/7a1266ef-3fb6-4f11-b7af-5bf7b5d44ea2

## 🌿 Knowledge Map

The first answer about a new topic often introduces unfamiliar ideas. Select a passage, open a branch from it, and return to the original answer when you are ready to continue. Branches can fork again, and each detour keeps a link to its source.

[![DSH screenshot showing the Knowledge Map with a main path, a quoted branch, and resource cards](docs/assets/knowledge-map.png)](docs/assets/knowledge-map.png)

- **Go from overview to full text.** Scan the tree as compact cards, then double-click a card to expand it. Select a node to read its conversation path from the root in the side panel.
- **Navigate a large tree.** Click Search or press `/` outside an editor. Use the arrow keys and Enter to jump to a result. Focus shows the current path and the next level of branches. Esc restores your previous view. Dragging and auto-layout in Focus change only the temporary positions. Edits and card sizes still persist.
- **Keep study materials next to the question.** Organize Q&A, editable notes, Markdown, and code cards along branches. A Markdown path export uses the material and note revisions the branch cited. Exporting the whole tree uses the latest content.
- **Compare drafts.** If another window changes a note or material, compare the local draft with the saved version before choosing which one to keep.
- **One session file holds the entire tree.** Conversation turns, materials, and parent links are appended to the same session log. Reopening the session reconstructs the tree, and following up from an older card inherits the conversation history along its ancestor path.

## 🧩 Code Map

Suppose you are reading `selectIntervals()` and want to understand why it sorts intervals before choosing them. Create a **Code Map** from the question card, then tell the AI which entry point or question to trace. The map opens within the same study tree.

[![DSH screenshot showing call edges from individual lines of code to their target functions](docs/assets/code-map.png)](docs/assets/code-map.png)

- **See which line makes the call.** Function cards show the relevant code, with edges linking call sites to target functions. Hover over a line or edge to see the relationship.
- **Trace a call chain.** Press `/` to find functions by name, module or file. Selecting a hidden function opens its branch. Focus shows direct callers and callees. Select a neighbouring function to keep tracing.
- **Inspect inputs and outputs.** View and edit example arguments and return values, or ask the AI to fill in examples for a walkthrough.
- **Explore one piece at a time.** Edit function cards and reconnect edges, or ask the AI to drill into a single line or function before returning to the Knowledge Map.
- **Resume and undo.** You can return to the tree during generation. With session storage available, refreshing the same tab reconnects to the pending request. Undo the last AI update before making another edit or reloading the page.

<sub>Both screenshots were captured in DSH with sample data in an isolated workspace.</sub>

## Install

From the [dsh-tree GitHub repository](https://github.com/sunmingqi-1/dsh-tree), choose the published build in the DSH Plugin Marketplace or clone the source and install it locally. Both paths work with DSH Web and Desktop.

### 🛍️ Install from the Plugin Marketplace

1. In DSH, open **Plugins → Plugin Marketplace → Discover** and search for `dsh-tree`.
2. Select the listing by **`sunmingqi-1`**, click **Install**, and follow the prompts to enable it.
3. Start a new session, choose the study canvas option (**「以学习画布开始」**), and ask your first question.

If the marketplace tab is missing, install and enable `dshmarket` from **Plugins → Add Plugin**.

[Marketplace listing](https://awesome-dsh-plugin.com/p/sunmingqi-1/dsh-tree/) · [GitHub Releases](https://github.com/sunmingqi-1/dsh-tree/releases)

**v0.10.0** includes Knowledge Map and Code Map for DSH `0.2.2-rc.5` and `0.3.0-rc.1`. If the marketplace still lists an older build, paste the [package URL](https://github.com/sunmingqi-1/dsh-tree/releases/download/v0.10.0/dsh-study-tree-0.10.0.tgz) into **Add Plugin**. For Web, you can also run the following command.

```sh
dsh plugin --profile web add -w "https://github.com/sunmingqi-1/dsh-tree/releases/download/v0.10.0/dsh-study-tree-0.10.0.tgz"
```

### 🛠️ Clone and install locally

```sh
git clone --branch v0.10.0 https://github.com/sunmingqi-1/dsh-tree.git
cd dsh-tree
npm ci
npm run build
```

Use Node.js 24.22.3 or a compatible version, npm, Git, tar and a full Git checkout. The build caches the rc.5 runtime from commit `31eb622` under `node_modules`.

The command below links the local build to the Web profile. For Desktop, use the in-app plugin manager or the CLI bundled with the app.

```sh
dsh plugin --profile web add "link:$(pwd)"
```

<details>
<summary>PowerShell installation command</summary>

```powershell
dsh plugin --profile web add "link:$((Resolve-Path .).Path.Replace('\', '/'))"
```

</details>

Reopen DSH after installation. For the default web profile, run `dsh web`.

## 🙌 Acknowledgments

Thanks to the DeepSeek team for open-sourcing DeepSeek Harness, which provides the session and plugin foundation for Study Tree.

## 📄 License

Study Tree is open source under the [MIT License](LICENSE). See [runtime/NOTICE](runtime/NOTICE) for bundled runtime components and their licenses.
