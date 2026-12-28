# Agent-Reach 来源

取自 [Panniantong/Agent-Reach 1.6.3](https://github.com/Panniantong/Agent-Reach/tree/6b0b283ef90c6078ba1e49d84bfd8b1b24b05722)，按 MIT 许可证随附。版权说明见 [LICENSE](./LICENSE)。

- 保留原始 `agent_reach/__init__.py`、`channels/{base,github,web}.py`、`runtime/{__init__,result,run}.py`、`utils/{process,text,url}.py`。为避免发现无关渠道，将 channels、utils 的包初始化文件设为空。
- 本项目新增 `__main__.py`，仅调用 Web 和 GitHub 的公开搜索、阅读实现。GitHub 使用无凭证的 API 请求。禁用外部命令、自动切换后端和登录态。无需 pip 或 Agent-Reach 的全局配置。
- `lib/reach-native.mjs` 为无 Python 环境提供同一版本上述公开接口的 JavaScript 移植，沿用 MIT 声明。只有运行环境检查失败时才会使用，网络失败或限流不会切换渠道重试。

更新时应对照固定版本逐文件复核，运行核心测试、界面测试及打包内核检查。
