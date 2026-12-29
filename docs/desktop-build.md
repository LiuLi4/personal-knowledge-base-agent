# 构建桌面版与检查安装包

Windows x64、Apple 芯片 Mac 和 Intel Mac 使用同一个工作台和同一套 Markdown、简历、同步与岗位模块。桌面壳提供窗口、菜单、文件选择、GitLab 连接、换机迁移和本机打印。终端版继续使用原来的入口。

## 准备环境

从项目根目录执行命令。桌面开发和打包需要 Node.js 22.12.0 及以上与 npm，两份锁文件要分别安装。若只想运行浏览器版，请看 [Web 快速启动](../README.md#源码快速启动)。

| 任务 | 额外条件 |
| --- | --- |
| 运行桌面开发版与桌面测试 | Windows x64 或 Mac，图形桌面，可写缓存目录。首次下载运行库需要 curl 和 GitHub Releases 访问权限 |
| 构建 Mac 安装包 | macOS 与 Apple 命令行工具。校验使用 `hdiutil`、`codesign`、`lipo` |
| 构建 Windows x64 安装包 | Windows x64 或 Mac，系统提供 curl、tar。脚本下载 NSIS。Windows 构建机需要完整版 7-Zip，可用 `PKB_7ZIP` 指向 `7z.exe`，Mac 构建机默认下载 7zz |

```bash
npm ci --ignore-scripts --omit=optional
npm --prefix desktop ci --ignore-scripts
npm run desktop
```

根目录的可选依赖包含 Codex CLI。省略它不影响桌面版。桌面版优先使用已选择的本机原生程序。需要命令行版的项目内 Codex 依赖时，改用 `npm ci --ignore-scripts`。单独重建应用图标时，在装有 Chrome 或 Edge 的 Mac 上运行 `node desktop/icons.mjs`。

首次使用会下载当前平台对应的 Electron 发行包，并核对固定的 SHA-256。默认下载与中间目录为 `.desktop-build`。可以通过 `PKB_DESKTOP_BUILD` 指定有足够空间的本机工作目录。离线环境需先备齐 npm 依赖，并将 [runtime.mjs](../desktop/runtime.mjs) 中目标平台的官方压缩文件放入工作目录的 `cache` 子目录。缓存同样需要通过校验。已有匹配版本的 Electron 时，可用 `PKB_ELECTRON` 指定开发和测试用可执行文件。打包仍会校验目标平台的发行包。

## 测试

```bash
npm test
npm run test:desktop
npm run test:browser
```

- 核心测试用合成数据检查 Markdown、选材、版本、岗位、同步、离线文件、锁、跨平台文件名、CLI 路径、令牌隔离和迁移。本地仓库测试会调用 `git init -b main`，请先确认 Git 可用。
- 桌面测试启动真实 Electron 窗口，使用临时用户目录。文件选择和确认对话框由测试提供虚构输入。测试对照 PDF 预览和另存文件的 SHA-256，重新提取中文，修改选材，切换知识库，重启，模拟 GitLab 绑定与断开，最后迁移到新目录。测试不要求真实 GitLab 令牌。
- 浏览器测试需要已安装的 Chrome 或 Edge，检查原浏览器工作台、PDF、版本、手机布局、导入和岗位筛选。可以用 `PKB_CHROME` 指向本机可执行文件。

## 生成安装包

在 Mac 上可以依次构建三个目标。在 Windows x64 上选择第一条。

```bash
npm run desktop:package -- win32-x64
npm run desktop:package -- darwin-arm64
npm run desktop:package -- darwin-x64
```

每条命令只构建指定平台。不加目标时构建当前平台。默认输出在 `.desktop-build/releases`，可以通过 `PKB_DESKTOP_OUT` 改到其他目录。安装包旁边有对应的 `.sha256` 文件。输出目录已有同名安装包时停止，便于保留之前的构建。设置 `PKB_KEEP_APP=1` 可在输出目录保留与本机架构相同的 Mac 应用。

| 目标 | 构建时的核对 |
| --- | --- |
| 所有目标 | 校验运行库下载摘要，按清单组装应用，逐项核对归档字节，检查 Electron 安全开关，复查最终文件摘要 |
| Windows x64 | 生成中文 NSIS 安装器，通过完整版 7-Zip 解压并逐文件比对。检查应用主程序的 AMD64 机器类型、中文产品名和归档完整性摘要 |
| macOS | 检查主程序与框架的架构，执行临时签名和严格验证，校验 DMG，只读挂载，核对图标、归档与 Applications 链接 |
| 构建机与目标匹配时 | 使用最终二进制和独立临时用户目录，验证首次打开、示例库、六个页面、公开检索运行环境、PDF 生成与导入 |

最终应用不包含测试入口。开发者可用 `node desktop/check-app.mjs "<本机应用路径>"` 重跑已打包程序测试。Mac 传入 `.app`，Windows 传入安装后的 `PKBAgent.exe`。测试会为临时实例打开本机调试端口，结束后关闭进程并清理临时目录。请仅在自己控制的测试机上运行。

公开检索的 Python 文件、原生适配、Markdown 解析器和授权声明由打包清单逐项指定。Windows 和 macOS 采用同一套应用代码。可设置 `PKB_REACH_PYTHON=native` 检查无 Python 的执行路径。浏览器测试的站点返回值均为离线样例。

## 发布前检查

1. 在干净的 Windows x64 测试账户中安装，检查中文开始菜单、可选桌面快捷方式、含空格的中文目录、保存 PDF、重启恢复和卸载。确认原库与索引保留。Mac 分别在 Apple 芯片和 Intel 设备上执行对应流程。
2. 从空白库和已有命令行库分别启动。验证取消文件对话框不会修改资料。拔出存储设备后，应用应保留原记录并提示重新选择。
3. 先用示例库完成两端迁移。检查 Markdown 原文、简历版本数、岗位数和联系方式显示开关。验证盘点目录为空、GitLab 未绑定。
4. 发布目录只取通用安装包和校验文件。不要上传 `.pkb`、本机库、配置、包含真实姓名的截图、构建缓存、私有索引或本地日志。

这个版本不带商业发布者证书。跨架构解包检查只能证明包内文件和构建目标一致。真实设备上的系统拦截、安装、授权和运行需要分别确认。后续正式分发请参考 [Electron 应用签名与公证](https://www.electronjs.org/docs/latest/tutorial/code-signing)。

## 架构和权限

- 本机 HTTP 工作台仅绑定 `127.0.0.1` 随机端口，每次打开生成临时密钥。选择库页面使用仅可读取固定资源的应用内协议。主窗口运行在独立内存会话，启用沙盒、上下文隔离和来源检查。外部 HTTPS 链接在确认后交给系统浏览器。
- 打印在独立、离线的临时窗口中使用 `printToPDF`。用户字段先做 HTML 转义。主进程只保存当前预览对应的文件，简历变动后需重新生成。
- 主进程只接受当前主窗口和主框架的有限请求。原生文件选择器决定读写目标。桌面版不向网页公开通用文件访问、命令执行或 IPC 接口。运行时关闭 Electron 的 RunAsNode、Node 环境选项和 Node 命令行检查器，要求从校验过的 ASAR 加载。
- 构建脚本与应用入口分离。`desktop/pack.mjs` 只收集产品代码、公开依赖、授权说明及虚构样例。打包时不会遍历用户主目录。运行时不包含 Playwright、Codex 二进制或构建工具。

参考 [Electron 安全建议](https://www.electronjs.org/docs/latest/tutorial/security)、[安全开关](https://www.electronjs.org/docs/latest/tutorial/fuses) 和 [ASAR 完整性](https://www.electronjs.org/docs/latest/tutorial/asar-integrity)。
