# 协作模式 · Neon 会员版

新建 DSH 会话，在发送第一条消息前选「协作模式 · Neon 会员版」。用原「协作模式」仍可自选主模型。新模式固定由 Google 官方 Antigravity 的 Gemini Neon High 主持，界面的普通 Google Gemini API 选项不能代替会员登录。

例子：让 Codex 在当前工程实现功能并跑测试，再让 DeepSeek 只读复核改动。你最后核实两个回执，列出风险。

## 安装

适用于 DSH 0.4.0-rc.1。需要本机已登录的官方 agy（实测 1.6.4）、原版 dsh-collab-mode 0.2.0-rc.1 或 rc.2、官方 Codex 子助手插件及其登录、DSH 的 DeepSeek 官方 API 配置。先执行 agy login --status 和 agy --no-server usage --json 检查账号。独立安装本目录，不覆盖原插件。

```sh
cd neon
npm pack --ignore-scripts
dsh plugin --profile desktop add -w --ignore-scripts --save-exact "$PWD/dsh-neon-commander-0.1.2.tgz"
```

保留包文件以供依赖重新安装。桌面应用在下次完全重启后加载新组合。若需移除，只运行 `dsh plugin --profile desktop remove -w dsh-neon-commander`，保留旧协作模式。

## 工作方式与限制

- DSH 展示对话。整轮由未修改的 agy ACP 主持，使用 Google 登录额度。只转交当前用户文字，不将模型注册为通用推理端点。没有 Neon 权限时停止。Codex 和 DeepSeek 子助手各自按 DSH 原配置用量计费。
- 每个会话独立启动仅监听 127.0.0.1 的临时 MCP 服务，仅暴露两种派活工具。Neon 跟随当前 DSH 会话的访问模式。完全访问时不额外启用 agy 终端沙箱，原生文件操作和命令可直接执行，包括工作区外的文件。工作区模式下保留 agy 终端沙箱，派活之外需要授权的操作交由 DSH 询问。只读模式下派活也需要审批。仅使用单次授权，无响应时不批准。更改访问模式会停止当前指挥官进程，下一轮按新模式恢复。子助手沿用原 DSH 配置。只在可信工程里使用。交付任务和回执会发给相应服务。
- 只支持文字任务。直接写明项目内路径。插件不限制单轮派活总数或任务时长。可以手动停止。建立 ACP 会话仍有连接超时，DSH 并发名额和服务商额度仍生效。助手结果同步回传，最多取前 24000 个字符。相同助手同轮同文任务合并。新旧模式互不修改，开始对话后换模式请新开会话。
- 重启后按 DSH 会话与目录绑定恢复同一个 ACP 会话。映射保存在 DSH_HOME/neon-commander，历史由 DSH 和 agy 分别保存。若 Google 端会话已删除，请新开会话。
