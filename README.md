# 个人知识库agent

把简历、项目记录、学习笔记和个人作品整理成可在 Obsidian 打开的 Markdown。投递时，左侧勾选有出处的经历，右侧预览并下载 A4 简历。换一个岗位可以另存一套选材，沿用同一份知识库。

笔记和简历保存在本机。可以直接用本地规则整理，也可以按需启用 Notion 单向备份、Codex CLI、GitLab 同步和 Agent-Reach 公开检索。

[桌面版下载](#桌面版下载) · [源码快速启动](#源码快速启动) · [依赖与环境](#依赖与环境) · [使用自己的资料](#使用自己的资料) · [环境变量](#环境变量) · [测试与打包](#测试与打包) · [常见问题](#常见问题)

## 选择运行方式

| 你的目标 | 选择 | 需要提前准备 |
| --- | --- | --- |
| 直接安装，在本机管理笔记和制作简历 | [桌面预览版 v0.3.0](#桌面版下载) | Windows 10/11 x64 或 macOS 13+。已内置运行环境和 PDF 引擎 |
| 体验最新功能 | [Web 版 v0.4.0](#源码快速启动) | Node.js、npm、Chrome 或 Edge、中文字体 |
| 用桌面窗口运行最新源码 | [桌面开发版 v0.4.0](#从源码启动桌面版) | Node.js 22.12.0 及以上、npm、curl 和图形桌面。首次启动自动下载 Electron |
| 制作 EXE 或 DMG | [测试与打包](#测试与打包) | 桌面开发环境和目标平台工具 |

**版本区别**　当前主分支 v0.4.0 新增[日常实践、一页排版和简历检查](docs/daily-and-resume.md)。下方 v0.3.0 安装包尚未包含这些功能。使用新版保存的一页排版偏好，请继续用新版编辑。

![v0.4.0 简历工作台。左侧按经历选材，右侧显示实际生成的 PDF。图中均为虚构资料](docs/studio.png)

## 桌面版下载

| 系统 | v0.3.0 安装包 | 打开方式 |
| --- | --- | --- |
| Windows 10 / 11，x64 | [下载 EXE](https://github.com/LiuLi4/personal-knowledge-base-agent/releases/download/v0.3.0/PKB-Agent-0.3.0-Windows-x64-Setup.exe) | 安装到当前用户，从开始菜单启动 |
| macOS 13+，Apple 芯片 | [下载 ARM64 DMG](https://github.com/LiuLi4/personal-knowledge-base-agent/releases/download/v0.3.0/PKB-Agent-0.3.0-macOS-arm64.dmg) | 打开镜像，拖到「应用程序」 |
| macOS 13+，Intel 芯片 | [下载 x64 DMG](https://github.com/LiuLi4/personal-knowledge-base-agent/releases/download/v0.3.0/PKB-Agent-0.3.0-macOS-x64.dmg) | 打开镜像，拖到「应用程序」 |

下载后对照 [SHA256SUMS.txt](https://github.com/LiuLi4/personal-knowledge-base-agent/releases/download/v0.3.0/SHA256SUMS.txt) 核验文件。Windows 包未做发布者签名，Mac 包使用临时签名，未经 Apple 公证。若系统阻止启动，请保留安全设置，可改用下方源码方式。

打开后先选「体验示例库」。已有本机配置时，点右上角的库名切换。已安装的桌面版无需另装 Node.js、npm、Chrome 或 Edge。

[发布说明](https://github.com/LiuLi4/personal-knowledge-base-agent/releases/tag/v0.3.0) · [校验命令、快捷键和换机迁移](docs/desktop.md)

## 源码快速启动

推荐 [Node.js](https://nodejs.org/zh-cn/download) 22.12.0 及以上的受支持版本，安装时保留 npm。Web 版生成 PDF 需要本机 [Chrome](https://www.google.com/chrome/) 或 [Edge](https://www.microsoft.com/zh-cn/edge/download)。以下命令可在 macOS 终端或 Windows PowerShell 执行。

### 1. 获取源码并安装依赖

已安装 [Git](https://git-scm.com/install/) 时可直接克隆。也可以[下载主分支 ZIP](https://github.com/LiuLi4/personal-knowledge-base-agent/archive/refs/heads/main.zip)，解压后在包含 `package.json` 和 `cli.mjs` 的目录打开终端，跳过下面两行。

```sh
git clone https://github.com/LiuLi4/personal-knowledge-base-agent.git
cd personal-knowledge-base-agent
```

```sh
node --version
npm --version
npm ci --ignore-scripts
```

只用本地规则时，可将最后一条替换为 `npm ci --ignore-scripts --omit=optional`，跳过项目内的 Codex CLI 等可选依赖。两种方式均按锁文件安装，无需全局安装 npm 包。

### 2. 运行 Web 示例

```sh
npm run check
npm run demo
```

确认检查结果包含「浏览器 可用」。即使显示「未检测到 Codex CLI」或「GitLab 未配置」，也可以继续。浏览器会打开独立的虚构示例库，默认端口 `4318`。

1. 在左侧取消勾选一条工作项目，确认右侧 PDF 同步变化。
2. 点击「一页排版」，查看实际字号和页数。内容装不下时，精简选材或改用自动分页。
3. 下载 PDF，确认中文可以选中和复制。回到终端按 `Ctrl+C` 停止示例。

程序仅监听 `127.0.0.1`。未自动打开时，复制终端输出的**完整本机地址**。其中含临时会话密钥，请勿转发或放入截图。

### 3. 打开自己的知识库

首次使用时，可以直接运行 `npm start` 使用默认库。想指定目录，请先备份已有笔记，再运行以下命令。将知识库放在源码目录之外。

```sh
node cli.mjs init --vault "~/我的知识库"
npm start
```

工作台默认端口为 `4317`。macOS 可双击源码目录里的 `打开工作台.command` 重新打开后台运行的 Web 工作台，服务未启动时会在终端启动。在 [Obsidian](https://obsidian.md/download) 中将同一文件夹作为本地仓库打开即可。已有选材后切换到另一套资料，请用桌面版切库，或为 CLI 选择新的 `--home`，详见[数据与恢复](#数据与恢复)。

### 从源码启动桌面版

在步骤 1 的项目根目录继续操作。桌面版有独立的开发依赖，已装过根目录依赖也要执行第一行。

```sh
npm --prefix desktop ci --ignore-scripts
npm run desktop
```

首次启动将相应架构的 Electron 发行包下载到 `.desktop-build/cache` 并核对 SHA-256。桌面预览和导出使用 Electron 内置引擎。`npm run check` 检查的是 Web 版外部浏览器，桌面端请用 `npm run test:desktop` 验证。

## 依赖与环境

### 必需软件

| 范围 | 版本与条件 | 自检 |
| --- | --- | --- |
| Web / CLI 源码 | [根目录](package.json)声明 Node.js ≥ 20.19.0。新安装建议选用[仍受支持的版本](https://nodejs.org/en/about/previous-releases)，如 Node.js 24 | `node -v`、`npm -v` |
| npm | 使用支持 v3 锁文件的 npm。本项目未单独限制 npm 版本，验证环境为 npm 10.8.2 | 在项目根目录运行 `npm ci --ignore-scripts` |
| Web 预览、CLI 导出及浏览器测试 | Chrome、Edge 二选一，或指定兼容 Chromium。`playwright-core` 不附带浏览器。系统需有中文字体，如苹方、微软雅黑或 Noto Sans CJK SC | `npm run check`，再下载示例 PDF 检查中文 |
| 桌面源码、桌面测试及打包 | [桌面目录](desktop/package.json)要求 Node.js ≥ 22.12.0。使用 Windows x64 或 Mac 的原生架构 Node.js，准备图形界面、可写缓存目录和 curl | `node -p "process.platform + '-' + process.arch"`，再运行 `curl --version`，Windows 使用 `curl.exe --version` |
| 源码下载与首次安装 | npm 需要访问包仓库。桌面运行库和打包工具按需从 GitHub Releases 下载。已安装版的本地笔记、规则整理与 PDF 生成可离线使用 | 受限网络可依照[构建说明](docs/desktop-build.md)预置缓存 |

普通使用无需数据库服务、Docker、Office、Obsidian 插件、Python 或模型账号。`npm run check` 会尝试启动本机浏览器并查询 Codex 版本。模型登录与 GitLab 访问权限需分别验证。

### 按功能选择的依赖

| 想使用的功能 | 额外准备 | 配置与验证 |
| --- | --- | --- |
| Obsidian 阅读与双向编辑 | 可选安装 Obsidian | 打开同一 Markdown 目录，编辑后在工作台刷新 |
| 读取本机 Git 提交 | Git 命令在 `PATH` 上，仓库有可读的 `.git` 目录 | `git --version`，然后在「资料同步」勾选仓库并填本人提交邮箱 |
| AI 整理与改写 | [Codex CLI](https://developers.openai.com/codex/cli/) 和有效登录 | Web 可用项目内可选依赖。桌面版需已安装的原生 `codex` 或 `codex.exe`，见[模型配置](#模型配置) |
| GitLab 增量同步 | 可访问的 HTTPS 实例、项目 ID 或完整路径、具备相应读取权限的令牌 | 手动执行一次同步验证，仅选获准的项目 |
| Agent-Reach 公开检索 | 网络连接。可选 [Python](https://www.python.org/downloads/) 3.10+ | 已附公开渠道。缺少兼容解释器时自动使用 JavaScript 适配，无需 pip 或全局安装 Agent-Reach |
| 读取扫描件中的文字 | 自行选择 OCR 工具并复核 | 导入可复制文字。内置提取支持文本型 PDF、DOCX、PPTX、HTML、Markdown、CSV、JSON 等 |

<details>
<summary>查看源码直接依赖、锁定版本与用途</summary>

以下版本来自[根锁文件](package-lock.json)、[桌面锁文件](desktop/package-lock.json)和[桌面运行库配置](desktop/runtime.mjs)。npm 依赖由安装命令统一处理。

| 功能 | 依赖 |
| --- | --- |
| 本机浏览器驱动、PDF 提取与预览 | `playwright-core` 1.66.1、`pdfjs-dist` 4.10.38 |
| Office 解压和 XML 解析、HTML 解析 | `fflate` 0.8.4、`saxes` 6.0.0、`parse5` 8.1.1 |
| 公开网页的地址与站点规则检查 | `ipaddr.js` 2.2.0、`robots-parser` 3.1.2 |
| 界面图标、开发格式化 | `lucide` 0.468.0、`prettier` 3.6.2 |
| 可选模型客户端 | `@openai/codex` 0.180.0 |
| 桌面运行库 | Electron 45.8.2，由项目下载并校验 |
| 桌面组装、归档与安全开关 | `@electron/packager` 20.3.1、`@electron/asar` 4.3.4、`@electron/fuses` 2.1.3、`@electron-internal/extract-zip` 1.0.11 |
| 仓库随附代码 | [Agent-Reach 1.6.3 公开渠道](vendor/agent-reach/UPSTREAM.md)、[Marked 17.0.5](vendor/marked/marked.esm.js) |

</details>

## 使用自己的资料

**工作区导航**　连接 Notion 后，打开工作台默认进入知识库。点击侧栏里的页面图标或标题阅读本地笔记，点击文件夹按钮查看子页面。在其他工作区也能用 `⌘ K`（Windows / Linux 用 `Ctrl K`）搜索本地笔记，按上下键选择，回车打开。

桌面宽度下可以收起侧栏，在笔记数量旁切换表格与列表。窄窗口会把导航移到顶部，并按正文宽度自动显示列表。布局偏好只保存在当前浏览器中。

1. **导入资料**　在「知识库 → 添加材料」粘贴一段工作记录或导入文档。完整简历可以按板块拆分。检查时间、职责和来源，确认后保存 Markdown。文件名和 Fork 记录只能提供线索。
2. **积累经验**　在「项目总览」按类型查项目，在「日常实践」记录开源学习、项目探索和常用软件。「更新进展」会将带日期的记录写回原笔记。办理流程用「整理方法」逐份核对原件，保留步骤、表格和材料要求。
3. **选择经历**　在「查看笔记 → 提取选材」确认要点，再到简历工作台勾选。在「编辑选材 → 所属经历」把工作项目关联到单位。关闭「单列未关联的项目」，让待确认项目留在素材库。[项目归属示例](docs/guide.md#把项目放到对应的经历下)
4. **生成个人画像**　在「知识库」点「生成导览」，或执行 `node cli.mjs organize`。程序生成 `00 首页/知识库导览.md`、`01 个人画像/求职画像草稿.md` 和 `90 资料核对/来源与待核材料.md`。遇到手改内容，会另存更新建议。
5. **核对岗位**　在「简历检查」中选择已保存的岗位或粘贴岗位描述，找出简历已覆盖的要求、未选入的相关经历和待核实的技能。点击「版本」分岗位保存文案、顺序与样式。程序不会自动投递或联系招聘方。

<details>
<summary>查看项目总览、方法整理和岗位对照的示例</summary>

![项目总览中按类型筛选笔记](docs/projects.png)

![左侧核对原文，右侧预览 Markdown 步骤和表格](docs/method.png)

![虚构职位的技能证据和待核项](docs/jobs.png)

</details>

<details>
<summary>用命令行导入示例岗位或导出一页 PDF</summary>

第一条命令会将仓库自带的虚构岗位写入当前库。第二条单独导出**当前已选材料**，不改变已保存的分页偏好。导出位置须在源码目录外，已有同名文件时请换新名称。

```sh
node cli.mjs jobs ./examples/jobs.csv
node cli.mjs export --one-page "~/求职稿-一页.pdf"
```

</details>

### 在 Notion 写作，自动备份到本地

1. 在 [Notion 开发者门户](https://www.notion.so/profile/integrations) 创建内部连接。只启用读取内容权限，在「Content access」中只添加要备份的根页面。请核对[授权范围](https://developers.notion.com/guides/get-started/authorization)。
2. 打开「资料同步 → 连接 Notion」，粘贴根页面链接。macOS 可在密码框输入内部连接令牌，验证后存入本机登录钥匙串。也可以在启动前设置环境变量 `PKB_NOTION_TOKEN`。请勿把令牌写入命令参数、笔记或仓库。
3. 连接成功后立即备份。工作台运行时默认每 60 分钟检查一次，可在「来源设置」修改共用间隔，或点「立即更新」。关闭服务、电脑休眠时暂停。同步面板显示上次成功时间、变更数量、错误及缺失页面。
4. 在「知识库 → Notion」搜索或打开笔记，点「Notion」回到原文编辑。点「Codex 整理」按提示确认内容，或「提取选材」再到简历工作台生成 PDF。定时备份不会调用 AI。AI 整理结果、本地新笔记和简历均留在本机，不会上传到 Notion。

命令行使用同一个私有状态目录。先在受保护的运行环境中设置令牌，再将示例链接替换为真实页面链接。通过 CLI 变更配置后，请重启已运行的工作台。

```sh
node cli.mjs notion "https://www.notion.so/你的根页面ID" --interval 60
node cli.mjs sync
```

无需界面时可单独运行 `node cli.mjs watch`。在「管理连接」断开或执行 `node cli.mjs notion-off` 会保留本地数据。要撤销远端授权，请在 Notion 管理连接。

**备份与恢复**

- [Notion Markdown API](https://developers.notion.com/reference/retrieve-page-markdown) 提供正文。备份包含根页面、下级页面和子数据库的记录页面，保留标题、表情图标、原文链接及本地上下级导航。不会跟随外部页面引用。数据库视图、完整属性、评论和附件二进制文件不在备份范围内。临时签名链接替换为原文入口。
- 正文以 Notion 为准。默认备份到 `~/.pkb-agent/Vault/Notion/`，使用自选库时写入该库的 `Notion/`。首次生成后固定文件路径，改名或在根页面内移动会更新标题和链接，保留求职选材与简历关联。远程页面被移除或不再可见时保留本地文件。
- 更新前将旧版（包括本地手改）存入私有目录的 `notion-history/`，按页面 ID 和内容摘要命名。需要恢复时，按笔记顶部的编号查找对应旧版，核对后将正文复制回 Notion。保管好明文备份和 `notion-index-*.json` 路径索引。
- 读取失败或正文截断时保留上次备份，请在「资料同步」查看错误并重试。单篇上限 2 MB，单次最多 4,900 页、128 MB 正文，最多 9 层目录。本地索引总计最多 5,000 篇笔记。

### 持续更新与 GitLab

在「资料同步 → 来源设置」选择有权读取的目录。首次盘点记录文件名、大小和时间等元数据，按需读取正文。可进一步勾选本机 Git 仓库、填写本人提交邮箱。更新记录写入 `91 本地动态`，核对后再选入简历。

- **桌面版**　在「资料同步 → GitLab」填写受信任的 HTTPS 实例、指定项目和只读令牌。默认仅保留当前会话，也可选择由系统加密保存。
- **Web / CLI**　在受保护的启动环境中设置 `PKB_GITLAB_TOKEN`。以下用示例地址演示绑定与同步，请替换实例和项目，配置变更后重启正在运行的工作台。

```sh
node cli.mjs gitlab https://gitlab.example.org group/service 123
node cli.mjs sync
```

首次回看近 30 天，之后按增量记录本人署名的提交和本人创建的合并请求动态。`node cli.mjs gitlab-off` 解除 CLI 绑定。令牌请勿写到命令参数、笔记、仓库或截图。[同步范围与限制](docs/guide.md#盘点规则) · [GitLab 权限说明](https://docs.gitlab.com/security/tokens/access_token_scopes/)

**定时运行**　已配置的来源默认每 60 分钟更新一次，可设 5–1440 分钟。只需保持桌面版、Web 服务或 `node cli.mjs watch` 其中一个进程运行。关闭浏览器标签页不会停止终端服务，按 `Ctrl+C` 可结束。没有安装系统定时任务。

<details>
<summary>只用终端设置盘点范围</summary>

`scan` 会将指定目录设为新的盘点范围并执行盘点。请换成本机已有的授权目录。示例最后一行会持续运行。

```sh
node cli.mjs scan "~/Documents/Projects" "~/Documents/Notes" --interval 60
node cli.mjs sync
node cli.mjs watch
```

</details>

### 模型配置

当前模型入口为 Codex CLI。Web / CLI 优先使用 `PKB_CODEX_BIN`，其次是根目录的可选 npm 依赖，最后查找 `PATH` 中的 `codex`。在已安装项目内 CLI 的环境执行以下命令，已登录时可跳过第二行。

```sh
npx --no-install codex --version
npx --no-install codex login
```

桌面版点击右上角库名，进入「本机设置」选择原生可执行文件。安装包没有捆绑 Codex。每次使用时核对待发送的片段，再确认交给 CLI。**本机启动 CLI 仍可能调用联网模型。** 定时盘点、排版和岗位词项比对不调用模型。

### 公开检索与个人 IP

Web 和桌面共用「公开检索」。在「个人 IP」记录账号用途、作品和复盘。点「GitHub 盘点」或使用 `node cli.mjs github octocat`，将公开仓库及 Fork 保存为 Markdown。示例用户名需换成目标公开账号。

| 入口 | 发出的内容和目标 |
| --- | --- |
| GitHub 检索与仓库盘点 | 公开仓库关键词、仓库地址或公开用户名，使用匿名 GitHub API |
| Agent-Reach 网页检索 | 手动输入的关键词及站点范围发送到 Exa。支持 BOSS 直聘、脉脉、腾讯招聘、百度招聘、知乎、小红书和抖音等 |
| 阅读公开页面 | 对支持的公开链接先检查站点规则，再经 Jina Reader 阅读。手动导入职位链接时也可以由应用直接读取允许访问的页面 |

请勿提交内网地址、个人后台链接或私人文档内容。遇到登录、验证或限流时，改用自己有权保存的正文或导出文件。服务不会读取浏览器 Cookie 或私信。[检索渠道和数据流](docs/organize-and-search.md) · [查看界面](docs/search.png)

## 环境变量

**首次试用可以全部留空。** 程序从启动进程读取环境变量，不自动加载 `.env`。更改后请重启对应进程。桌面图标启动的应用可能没有继承终端环境。

| 变量 | 适用范围 | 何时设置 |
| --- | --- | --- |
| `PKB_AGENT_HOME` | Web、CLI、桌面 | 单独指定私有索引和偏好目录。CLI 的 `--home` 优先。笔记目录用 `init --vault` 指定 |
| `PKB_CHROME` | Web、CLI、浏览器测试 | 找不到浏览器时指向本机可执行文件，macOS 要指向 `.app` 内的实际程序 |
| `PKB_CODEX_BIN` | Web、CLI、桌面 | 指向可信的 Codex 可执行文件。桌面可改用设置页选择 |
| `PKB_NOTION_TOKEN` | Web、CLI、桌面 | 绑定 Notion 根页面时使用，macOS 可改用钥匙串 |
| `PKB_GITLAB_TOKEN` | Web、CLI | 仅在配置 GitLab 项目时使用。桌面端使用自己的凭据设置 |
| `PKB_REACH_PYTHON` | 公开检索 | 指定可信 Python 3.10+ 的绝对路径。值为 `native` 时直接使用内置 JavaScript 适配 |

桌面运行库、缓存路径及测试截图选项见[测试与打包](#测试与打包)。

浏览器自动检测失败时，按系统选一组命令并改为实际安装路径。设置仅对当前终端及其子进程生效。

**macOS · zsh**

```sh
export PKB_CHROME="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
npm run check
```

**Windows · PowerShell**

```powershell
$env:PKB_CHROME = "C:\Program Files\Google\Chrome\Application\chrome.exe"
npm run check
```

## 测试与打包

在项目根目录执行。测试使用虚构数据和模拟 GitLab 接口，不需要提供个人凭据。

| 命令 | 额外条件 | 覆盖范围 |
| --- | --- | --- |
| `npm test` | 已安装根目录依赖，Git 支持 `git init -b` | 笔记、选材、排版、同步、岗位、迁移 |
| `npm run test:browser` | 本机 Chrome 或 Edge、中文字体 | Web 工作流、PDF 回读、版本、公开检索和移动布局 |
| `npm run test:desktop` | 根目录和桌面目录依赖、可用图形桌面、Electron | 真实窗口、换库、另存 PDF、重启与迁移 |

**v0.4.0 验证环境**　Intel Mac、npm 10.8.2。Node.js 22.22.0 下通过单元、浏览器和桌面测试。Node.js 24.24.0 下跳过可选依赖，验证了单元测试、示例库、空白库和一页 PDF 导出。Windows 和 Apple 芯片 Mac 还需在对应设备上验证。

完成[桌面源码安装](#从源码启动桌面版)后，按目标选择一条打包命令。脚本会下载缺失的固定版本工具并检查摘要。安装包和同名 `.sha256` 文件默认写到 `.desktop-build/releases`，不会覆盖同名安装包。

| 目标 | 命令 | 构建条件 |
| --- | --- | --- |
| Windows x64 | `npm run desktop:package -- win32-x64` | Windows x64 或 Mac，需 curl、tar。脚本获取 NSIS。Windows 构建机安装完整版 [7-Zip](https://www.7-zip.org/download.html)。Mac 构建机自动获取 7zz |
| Apple 芯片 Mac | `npm run desktop:package -- darwin-arm64` | macOS、[Apple 命令行工具](https://developer.apple.com/documentation/xcode/installing-the-command-line-tools/)，可运行 hdiutil、codesign、lipo |
| Intel Mac | `npm run desktop:package -- darwin-x64` | 与上行相同 |

<details>
<summary>桌面开发、测试与打包用环境变量</summary>

| 变量 | 用途 |
| --- | --- |
| `PKB_DESKTOP_BUILD` | 缓存和临时目录，默认 `.desktop-build` |
| `PKB_DESKTOP_OUT` | 安装包输出目录，默认是构建目录下的 `releases` |
| `PKB_ELECTRON` | 开发和测试时使用已有 Electron 可执行文件，建议与项目固定版本一致 |
| `PKB_7ZIP` | 制作 Windows 包时，指定支持 NSIS 的完整版 7-Zip 可执行文件绝对路径 |
| `PKB_KEEP_APP=1` | 保留与构建机架构相同的 Mac 应用 |
| `PKB_KEEP_FAILED=1` | 保留失败的临时构建目录，便于排查 |
| `PKB_TEST_SCREENSHOTS`、`PKB_DESKTOP_PREVIEWS` | 分别给 Web 流程测试和桌面测试指定已有的截图目录 |
| `PKB_DEMO_SCREENSHOTS=1` | 在浏览器测试中重生成部分 `docs/*.png`，会改动仓库里的示例截图 |

</details>

[构建缓存、签名和安装包验证](docs/desktop-build.md) · [桌面版界面示例](docs/desktop-studio.png)

## 数据与恢复

| 内容 | 默认位置 |
| --- | --- |
| 私有状态目录 | macOS 为 `~/.pkb-agent`，Windows 为 `%USERPROFILE%\.pkb-agent` |
| 默认 Web 知识库 | 私有状态目录下的 `Vault`，指定其他目录后以该目录为准 |
| 示例库 | Web 为 `demo-space`，桌面为 `desktop-demo`，分别与正式库隔离 |
| 当前选材、保存版本和岗位 | 私有状态目录下的 `resume.json`、`versions.json`、`jobs.json`。桌面新增库有独立索引 |

笔记、PDF、索引和 `.pkb` 迁移文件可能包含个人信息，以明文存放。请将知识库和私有状态目录保存在代码仓库之外。完整备份时先关闭应用，同时保留两处目录，跳过临时的 `session.json`、`active.lock`。桌面迁移文件不含图片、PDF、插件、GitLab 凭据或扫描配置。

需要另一套独立资料时，给每条命令传入同一个新 `--home`。例如，先执行 `node cli.mjs init --home "~/.pkb-study" --vault "~/学习笔记"`，再执行 `npm start -- --home "~/.pkb-study"`。

[文件位置与恢复](docs/guide.md#文件位置) · [迁移到另一台电脑](docs/desktop.md#换电脑)

## 常见问题

| 现象 | 处理方法 |
| --- | --- |
| `npm ci` 提示版本不兼容或找不到锁文件 | 确认 `node -v` 和当前目录。桌面开发用 Node.js ≥ 22.12.0，在项目根目录分别安装两组依赖 |
| PowerShell 阻止执行 `npm.ps1` | 使用 `npm.cmd` 运行同一命令，如 `npm.cmd run check` |
| Web 提示浏览器缺失或无法生成 PDF | 检查 [PKB_CHROME 路径](#环境变量)，运行 `npm run check`。中文缺字时先确认系统字体 |
| 端口被占用或链接已过期 | 先关闭旧进程，执行 `npm start -- --port 4320 --no-open`，打开终端显示的新地址 |
| 盘点提示目录不支持 | 选择本人的本地项目或文档目录，避开符号链接、云盘、知识库、私有索引和本程序的源码目录。详见[盘点规则](docs/guide.md#盘点规则) |
| 桌面开发报缺少 `@electron` 模块 | 从项目根目录执行 `npm --prefix desktop ci --ignore-scripts`。运行库下载失败时检查 GitHub Releases 的访问和[缓存](docs/desktop-build.md#准备环境) |
| 已有笔记却看不到简历条目 | 在「查看笔记 → 提取选材」核对内容并勾选。来源或所属经历有变化时，先重新核对 |
| 一页模式报内容超出 | 缩短说明或减少选材，也可切换自动分页。屏幕预览缩放不会改变打印页数 |

[使用指南](docs/guide.md) · [日常实践与一页简历](docs/daily-and-resume.md) · [项目与方法库](docs/organize-and-search.md) · [岗位 CSV 示例](examples/jobs.csv)
