# 在独立 Web 配置里使用 GPT-6.3 Astra

[试用脚本](../scripts/setup-astra63.sh)只适配 DSH 0.4.0-rc.1。它新建 `collab-astra63`，默认选中协作模式，保留原有 desktop 和 web 配置。基础安装包仍然只增加一个预设。

## 安装和启动

在 macOS 上准备好对应版本的 DSH CLI、npm、可用的 Codex 登录及支持该模型的账号。在此仓库根目录运行一次安装，再启动。

```sh
sh scripts/setup-astra63.sh
dsh --profile collab-astra63
```

已有同名目录时脚本会退出。主模型仍可自选，DeepSeek Flash 需要自己的凭据。用于委派的 Codex 固定为 `gpt-6.3-astra`，采用 `approve-for-me`，以工作区写入权限启动。该配置内的其他模式如果调用官方 Codex 工具，也会使用这一设置。

## 为什么单独装

[官方 0.4.0-rc.1 插件](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.4.0-rc.1/packages/subagent/subagent-codex/package.json)固定依赖 Codex 0.153.4，[启动时使用包内程序](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.4.0-rc.1/packages/subagent/subagent-codex/src/run.ts)。实测同一 ChatGPT 账号在该版本请求 6.3 时返回 HTTP 400，单独升级系统里的 codex 命令不会改变插件使用的程序。

脚本用 [pnpm overrides](https://pnpm.io/settings#overrides) 仅将这个版本的官方插件依赖改为 Codex 0.180.0。该组合是本项目实测的兼容方案。不同账号能用的模型可能不同，升级 DSH 后需要重新确认。首次安装需要联网下载 Codex。只安装通用预设时可跳过此脚本。

## 验收与退出

在临时工作区测试「只让 Codex 新建 result.txt，写入 READY，主助手读回核对。如果 Codex 不可用就报告错误，别改派」。检查调用记录里确有 `subagent_codex` 和完成通知，再自己检查文件。主模型菜单显示的是主助手，单凭菜单看不到子助手的模型。安装或收到接单消息都不能证明账号能用该模型。

结束时关闭服务，原来的启动方式继续有效。安装命令报错退出时，脚本会把未完成的目录保留为 `collab-astra63.failed`（如有同名备份会顺延编号），然后可以重试。需要移除时，请先退出这个试用服务，再将 `${DSH_HOME:-$HOME/.dsh}/profiles/collab-astra63` 整个移到备份位置。该目录内的安装包需要和配置放在一起。会话及工作区文件另存，移动配置目录不会清理它们。

## 复测安装

维护者可运行 `DSH_TEST_ASTRA63=1 npm test`。测试会联网安装官方插件和 Codex，检查新配置、重复安装保护及原 Web 配置，再清理临时目录。测试不调用模型。
