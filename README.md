# 个人知识库agent

把平时分散在电脑、个人作品和 GitLab 中的经历写成可带走的 Markdown。找工作时，在左边挑选事实，右边实时查看可下载的 A4 简历 PDF。导入目标岗位，还能回到每一项经历核对技能证据。

**Windows · macOS · 本机存储 · Obsidian 兼容 · 可选 Codex CLI · Agent-Reach 公开检索 · 中文界面**

## 桌面版下载

[查看 v0.3.0 预览版和 SHA-256 校验文件](https://github.com/LiuLi4/personal-knowledge-base-agent/releases/tag/v0.3.0)　·　[桌面版使用指南](docs/desktop.md)

| 系统 | 安装包 | 启动方式 |
| --- | --- | --- |
| Windows 10 / 11 x64 | [下载 EXE](https://github.com/LiuLi4/personal-knowledge-base-agent/releases/download/v0.3.0/PKB-Agent-0.3.0-Windows-x64-Setup.exe) | 为当前用户安装，从开始菜单打开 |
| macOS 13+，Apple 芯片 | [下载 ARM64 DMG](https://github.com/LiuLi4/personal-knowledge-base-agent/releases/download/v0.3.0/PKB-Agent-0.3.0-macOS-arm64.dmg) | 打开镜像，将应用拖到「应用程序」 |
| macOS 13+，Intel 芯片 | [下载 x64 DMG](https://github.com/LiuLi4/personal-knowledge-base-agent/releases/download/v0.3.0/PKB-Agent-0.3.0-macOS-x64.dmg) | 打开镜像，将应用拖到「应用程序」 |

桌面版内置 PDF 排版引擎，无需另外安装 Node.js 或浏览器。首次启动可选「体验示例库」，使用虚构经历试做简历。已配置命令行版时，桌面版会沿用原库。右上角的库名可以切换知识库、配置 Codex CLI 或导出迁移文件。

**预览版提示**　Windows 包未做发布者签名。Mac 使用本地临时签名，未做 Apple 开发者签名或公证。系统可能提示或阻止启动。请核对来源和校验值，保留系统安全设置。[从源码运行和验证](docs/desktop-build.md)

![桌面应用中的虚构示例，左侧选择经历，右侧预览实际生成的简历 PDF](docs/desktop-studio.png)

**工作项目归属**　每个项目仍可独立成篇。在「编辑选材 → 所属经历」选择对应的任职、实习或教育记录，预览和 PDF 会把项目缩进到那条经历下。可在「样式」关闭「单列未关联的项目」，让未确认归属的项目留在素材库。[查看操作步骤](docs/guide.md#把项目放到对应的经历下)

## 命令行与浏览器版试用

使用 Node.js 22.12+、npm 和已安装的 Chrome 或 Edge。请确保系统有可显示中文的字体。应用不需要数据库服务、Obsidian 插件或云端账号。

```bash
git clone https://github.com/LiuLi4/personal-knowledge-base-agent.git
cd personal-knowledge-base-agent
npm ci --ignore-scripts
npm run demo
```

浏览器会打开独立演示空间。取消勾选一个项目，观察 PDF 变化。去「岗位探索」查看每个技能词对应的笔记，再下载一份简历。演示中的人物、公司和经历均为虚构。用 Ctrl+C 停止。

### 建立自己的知识库

```bash
# 可选。已有笔记时，先备份，指定一个本机私有 Markdown 目录
node cli.mjs init --vault "~/我的知识库"
npm start
```

不指定目录时，默认使用 `~/.pkb-agent/Vault`。在 Obsidian 中选择「打开本地仓库」即可。保持应用进程运行才能定时更新。仅关闭浏览器页面不会停止终端进程。

1. **添加资料。** 在「知识库」粘贴简历、经历、账号介绍、博客或项目复盘，也可以从 PDF、DOCX、PPTX、Markdown、HTML 和纯文本提取。对含板块标题的完整简历，可点击「按简历板块拆分」，逐段修改、留存并选择是否直接生成 PDF。选择有权访问的公开主页或作品时，可按需获取公开摘要。管理后台请用本人导出的内容。
2. **盘点电脑。** 在「资料同步」选择一个或多个目录。可以选择个人主目录扩大范围。先看元数据，按需选择正文。缓存、常见凭据、符号链接等会被跳过。建议先从自己的项目和文档目录开始。
3. **整理经历。** 本地规则可先选取要点。需要模型时，选择「Codex 整理」，逐次检查短文或候选文件名。确认草稿后写入 Markdown。仅凭文件名、Fork、他人提交或团队结果无法确定个人贡献。
4. **生成简历。** 打开笔记提取求职选材，在工作台勾选，填写姓名和求职方向。可在板块中调整顺序、编辑文案、改字体和颜色、隐藏联系方式。点击姓名旁的「版本」，将不同岗位的选材、措辞、顺序与样式分开保存，随时切换。桌面版用内置引擎排版，浏览器版调用本机浏览器。预览和保存使用同一份 PDF。内容过长时保留多页。
5. **匹配岗位。** 导入职位或分析允许读取的公开页面，按年限、学历、城市和技能证据筛选，回看尚缺的项目实例。不会自动投递或联系招聘方。

![虚构岗位演示，分开显示已见依据和待补能力](docs/jobs.png)

## 在空白目录里复现建库过程

先录入本人指定的简历，再添加一个代表作和一条可复核的工作记录，核对后在工作台勾选。在「知识库」点「生成导览」，或在终端运行 `node cli.mjs organize`。程序用同一批笔记生成三份普通 Markdown。

| 文件 | 用来回答 |
| --- | --- |
| 00 首页 / 知识库导览 | 有哪些学习、工作、项目、个人创作和职业资料？ |
| 01 个人画像 / 求职画像草稿 | 选中的要点能讲出怎样的个人经历？每一句从哪里来？ |
| 90 资料核对 / 来源与待核材料 | 哪些只是一篇笔记，哪些已选，哪些原文有变化？ |

输出保留相对链接。第一次没有资料时会提供起步说明。调整选材、改动笔记或添加来源后可重建，手写版本保留并生成更新建议。这个操作不会扫描新目录、调用模型或发布任何内容。

## 找项目和复用方法

进入「知识库 → 项目总览」，按重点项目、工作项目、个人探索和项目记录筛选。项目卡片引用已有笔记和选材，显示原记录中的状态。打开卡片可查看证据和相关笔记。目录与磁盘层级一致，搜索会查标题、路径、编号和正文。

![虚构示例的项目总览](docs/projects.png)

「整理方法」一次对应一份原件。选择分类和主题，左边核对正文，右边预览 Markdown 标题、步骤和表格，再保存到 `09 方法库`。同名文件保留。已有笔记可在本篇目录跳转，沿相对链接查看下一步或返回上篇。

![原文与 Markdown 并排预览](docs/method.png)

## 用 Agent-Reach 检索公开资料

浏览器和桌面版共用「公开检索」。可从「岗位探索」查 BOSS 直聘、脉脉、腾讯招聘和百度招聘，也可以从「个人 IP」查知乎、小红书和抖音，或直接搜索 GitHub 仓库。关键词搜索返回公开线索，需核对原始页面。保存笔记和加入岗位对照是两个独立动作。

![公开检索的站点与使用入口](docs/search.png)

应用内置 [Agent-Reach](https://github.com/Panniantong/Agent-Reach) 的公开检索和阅读代码。只在显式操作后联网。GitHub 请求使用匿名 API，其他关键词交给 Exa，读取支持站点的公开链接会先核验站点规则，再交给 Jina Reader。不会自动上传笔记或带入浏览器登录态。可用性取决于站点和服务额度。遇到登录、验证或限流，停止当次读取，可手动粘贴有权使用的资料。

[目录、方法、站点与数据流说明](docs/organize-and-search.md) · [上游版本和授权](vendor/agent-reach/UPSTREAM.md)

## 账号与作品

在「个人 IP」中记录账号用途、作品与反馈。点击「GitHub 盘点」并输入公开用户名，或者运行 `node cli.mjs github octocat`，通过 [GitHub 公开仓库接口](https://docs.github.com/en/rest/repos/repos#list-repositories-for-a-user) 分页生成含 Fork 的 Markdown 清单。不读取已登录的私人仓库。单次最多 50 页，每页 100 条，遇限流或中断时保留之前的完整清单。

## 持续更新与 GitLab

在「资料同步 → 来源设置」选择目录，首次更新后可勾选本地 Git 仓库并设置本人提交邮箱。默认每 60 分钟盘点一次，可调整为 5–1440 分钟。也可以只启动前台采集进程。

```bash
# scan 会把这些目录设为新的盘点范围
node cli.mjs scan ~/Documents/Projects ~/Documents/Notes --interval 60
node cli.mjs sync
node cli.mjs watch
```

桌面版在「资料同步 → GitLab」输入可信实例、要同步的项目和只读令牌。默认只在本次打开期间使用，也可选择由系统加密保存。模型不会在同步时被调用。

命令行版只读取明确绑定的项目。先用本机密钥管理工具或受保护的终端环境设置 `PKB_GITLAB_TOKEN`，使用具备必要只读权限的账号。不要把令牌放进命令行参数、笔记、配置文件或仓库。项目可用数字 ID 或组路径指定。

```bash
node cli.mjs gitlab https://gitlab.example.org group/service 123
node cli.mjs sync
node cli.mjs gitlab-off
```

初次回看近 30 天，后续从上次成功时刻向前重叠一分钟。读取本人邮箱匹配的提交、本人创建或更新的合并请求状态，按提交 SHA 或合并请求版本去重。可通过私有配置补充提交邮箱。切换配置后重启工作台。同步默认写入「91 本地动态」，需要人确认后才选入简历。同步不会调用模型。

## 首版模型接口

首版仅集成 **Codex CLI**。桌面版查找本机原生的 `codex` 或 `codex.exe`，也可从「本机设置」手动选择。命令行版在系统支持的平台通过 npm 安装项目内的可选 CLI 依赖。也可以通过 `PKB_CODEX_BIN` 指向已安装的兼容版本。使用自己的登录方式，按需运行 `npx --no-install codex login`。没有模型账号也能完成本地盘点、规则提取、PDF 和岗位词项对照。

本机启动 CLI 并不代表模型离线运行。检查每次实际发送的内容，企业资料请先遵循所在组织的授权和保密要求。应用把确认后的片段通过标准输入传给临时、只读的 CLI，要求结构化结果，禁用网页检索、子代理与常用工具。输出须由本人复核。详见 [Codex 非交互模式](https://developers.openai.com/codex/noninteractive/)。

## 岗位来源

```bash
node cli.mjs jobs ./examples/jobs.csv
node cli.mjs jobs "https://公开职位地址"
node cli.mjs export ~/Documents/我的求职稿.pdf
```

支持 JSON、CSV、粘贴文本、静态 HTML、JobPosting JSON-LD 及部分常用招聘卡片。支持 BOSS 直聘、脉脉等允许访问的公开链接。每次显式请求一个页面，先检查 robots 规则，拒绝登录、验证、重定向和非公网目标。动态渲染、页面变化或访问限制可能无法直接解析，届时请导入有权使用的文字。不会提取浏览器 Cookie、私信或候选人档案。抓取时间不等于招聘发布时间，申请前请复核原文。

## 运行与验证

- `npm run check` 检查浏览器、Codex、笔记与 GitLab 配置状态。
- `npm test` 运行本机合成数据测试。GitLab 使用模拟接口，测试无需令牌。
- `npm run test:browser` 用真实 Chrome 或 Edge 验证文件导入、PDF 下载、变更、页面布局和岗位功能。
- `npm start -- --port 4320 --no-open` 在自选端口运行并只在终端输出本机访问链接。
- `PKB_CHROME` 可指定 Chrome 系浏览器的可执行文件路径。Linux 缺少中文字体时请先安装本系统的 CJK 字体。

## 数据与恢复

两个版本都仅监听本机回环地址。浏览器版的启动链接含临时凭据，请勿转发。配置、索引和求职筛选条件保留在 `~/.pkb-agent`。用 `--home` 或 `PKB_AGENT_HOME` 隔离不同用户和资料集。Markdown、简历和岗位为本地明文，桌面版选择记住的 GitLab 令牌单独使用系统加密。同步盘、机器共享、浏览器下载、备份范围由使用者管理。**请把私人知识库放在代码仓库之外。**

- [Windows 和 Mac 桌面版、换机迁移](docs/desktop.md)
- [构建安装包与测试](docs/desktop-build.md)
- [数据流、目录与回退](docs/guide.md)
- [岗位 CSV 结构及示例](examples/jobs.csv)
- [GitLab 提交](https://docs.gitlab.com/api/commits/)、[合并请求](https://docs.gitlab.com/api/merge_requests/)及[鉴权文档](https://docs.gitlab.com/api/rest/authentication/)

该仓库只包含通用程序、说明和虚构演示。
