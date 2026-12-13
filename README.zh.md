<p align="center">
  <img src="icon.svg" width="72" height="72" alt="Study Tree" />
</p>

<h1 align="center">Study Tree</h1>

<p align="center"><strong>让 DeepSeek Harness 的 Session 从线性列表变成树形，并构建学习树和代码调用图。</strong></p>

<p align="center">
  <a href="https://awesome-dsh-plugin.com/p/sunmingqi-1/dsh-tree/"><img src="https://img.shields.io/badge/DSH-%E6%8F%92%E4%BB%B6%E5%B8%82%E5%9C%BA-4F64AD?style=flat-square" alt="DSH 插件市场" /></a>
  <a href="https://github.com/sunmingqi-1/dsh-tree/stargazers"><img src="https://img.shields.io/github/stars/sunmingqi-1/dsh-tree?style=flat-square&amp;logo=github&amp;color=B58138" alt="GitHub 星标" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-2F8069?style=flat-square" alt="MIT 协议" /></a>
</p>

<p align="center">
  简体中文 · <a href="README.md">English</a> · <a href="#安装">📦 安装</a>
</p>

## 🎬 演示视频

https://github.com/user-attachments/assets/7a1266ef-3fb6-4f11-b7af-5bf7b5d44ea2

## 🌿 学习树（Knowledge Map）

学习一个新主题时，第一条回答往往带出几个陌生概念。你可以选中其中一段，沿原文开一条分支，弄懂后回到原来的回答继续。一个分支也可以再分叉，复习时还能找到最初的问题和引用出处。

[![DSH 实机截图：学习树概览，包含主线追问、引用分支和资料卡](docs/assets/knowledge-map.png)](docs/assets/knowledge-map.png)

- **从概览到全文。** 用紧凑卡片查看整棵树。双击卡片就地展开，选中节点后可在右侧沿根节点到当前节点阅读对话。
- **在大图里定位。** 点击查找按钮，或在输入框外按 `/`。用上下方向键选择结果，按 Enter 跳转。点击画布底部的「聚焦」只看当前路径和下一层分支，按 Esc 退出并回到原视野。聚焦时拖动和自动布局只改变临时位置，编辑和调整卡片尺寸仍会保存。
- **把学习材料放在问题旁边。** 问答、可编辑笔记、Markdown 资料卡和代码卡都可沿分支组织。导出当前路径时，Markdown 会保留分支当时引用的资料和笔记版本。导出整棵树时使用最新内容。
- **对比草稿。** 同一份资料或笔记在其他窗口被修改时，点击「对比版本」，可选择保留本地草稿或使用已保存的版本。
- **一个 Session 文件保存整棵树。** 插件把问答、资料和父子关系追加写入同一份会话日志。重新打开时从日志还原树，从旧节点追问时只继承那条祖先路径的对话历史。

## 🧩 代码调用图（Code Map）

例如，读 `selectIntervals()` 时，你想弄清「区间为什么先排序，再怎么筛选」。在对应问答卡上点击**创建代码调用图**，告诉 AI 想追踪哪个入口或问题，就能在同一棵学习树中打开一张调用图。

[![DSH 实机截图：代码调用图将具体代码行连接到被调用的函数](docs/assets/code-map.png)](docs/assets/code-map.png)

- **从哪一行调用。** 每张函数卡保留关键代码，连线从调用行指向目标函数。悬停代码行或连线时可以看到对应关系。
- **追踪上下游。** 按 `/` 查找函数名、模块或文件。选中折叠结果时会展开通往它的路径。点击「聚焦」只看当前函数与直接相连的函数，再点另一张卡片继续追踪。
- **传入什么，返回什么。** 选中函数，在「调用样例」中查看或编辑参数与返回值。切到「函数定义」或「骨架代码」可编辑来源和实现。
- **只展开当前关心的地方。** 可以手动改函数卡或调整连线，也可以让 AI 深挖一行或一个函数，再回到学习树继续追问。
- **继续生成和撤销。** 任务开始后，可以返回学习树。浏览器允许会话存储时，在同一标签页刷新也能接回任务。AI 更新后，在继续编辑或刷新前，可点击「撤销」恢复上一次修改前的图。

<sub>两张图片均为 DSH 实机截图，内容使用隔离工作区中的示例数据。</sub>

## 安装

从 [dsh-tree GitHub 仓库](https://github.com/sunmingqi-1/dsh-tree) 出发，可以在 DSH 插件市场安装发布版，也可以克隆源码后安装本地版。两种方式都可用于 DSH 网页端和桌面端。

### 🛍️ 从插件市场安装

1. 在 DSH 打开 **插件 → 插件市场 → 发现**，搜索 `dsh-tree`。
2. 找到作者为 **`sunmingqi-1`** 的条目，点击 **安装**。安装完成后按 DSH 提示启用。
3. 打开新会话，点击 **「以学习画布开始」**，输入第一个学习问题。

如果看不到「插件市场」，可先在 **插件 → 添加插件** 中安装并启用 `dshmarket`。

[查看市场条目](https://awesome-dsh-plugin.com/p/sunmingqi-1/dsh-tree/) · [查看 GitHub Releases](https://github.com/sunmingqi-1/dsh-tree/releases)

**v0.10.0** 包含知识画布和代码调用图，支持 DSH `0.2.2-rc.5` 和 `0.3.0-rc.1`。如果市场还显示旧版，可以在 DSH 的「添加插件」中粘贴[安装包地址](https://github.com/sunmingqi-1/dsh-tree/releases/download/v0.10.0/dsh-study-tree-0.10.0.tgz)。网页端也可以运行下面的命令。

```sh
dsh plugin --profile web add -w "https://github.com/sunmingqi-1/dsh-tree/releases/download/v0.10.0/dsh-study-tree-0.10.0.tgz"
```

### 🛠️ 克隆源码并安装到本地

```sh
git clone --branch v0.10.0 https://github.com/sunmingqi-1/dsh-tree.git
cd dsh-tree
npm ci
npm run build
```

构建需要 Node.js 24.22.3 或兼容版本、npm、Git、tar 和完整的 Git 历史。构建脚本会从提交 `31eb622` 独立构建旧版适配层并缓存到 `node_modules` 中。

下面以网页端的 `web` 配置为例。桌面端请使用应用内的插件管理功能或随应用提供的命令行工具。

```sh
dsh plugin --profile web add "link:$(pwd)"
```

<details>
<summary>PowerShell 安装命令</summary>

```powershell
dsh plugin --profile web add "link:$((Resolve-Path .).Path.Replace('\', '/'))"
```

</details>

安装后重新打开 DSH。网页端可用 `dsh web` 启动默认网页配置。

## 🙌 致谢

感谢 DeepSeek 团队开源 DeepSeek Harness，为 Study Tree 提供了会话与插件基础。

## 📄 开源协议

Study Tree 以 [MIT License](LICENSE) 开源。打包运行组件的来源及许可见 [runtime/NOTICE](runtime/NOTICE)。
