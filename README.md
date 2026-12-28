# DeepSeek Harness 协作模式

**小事直接做，编程交给 Codex，主助手负责验收。** 主模型由你选。需要追问或 Codex 不可用时，可让 DeepSeek Flash 接手，需配置 DeepSeek 官方 API 密钥。

当前版本 **0.2.0-rc.2**，适配 DSH 0.4。仍在用 DSH 0.3 请保留 [协作模式 0.1.2](https://github.com/KRATSZ/dsh-collab-mode/tree/3a7a3e891d24564f8d34c5221d4d518a1db457a1)。

两种协作模式都不额外限制每轮派活总数和执行时长。普通版的修复尝试按实际进展继续。DSH 的并发名额、目标轮数和服务商额度仍生效。

## 可选的 Neon 会员指挥官

保留原协作模式，另装 [Neon 插件](neon/README.md)。完全退出并重开 DSH，新建会话，在输入框上方的 Agent 预设中选择 **协作模式 · Neon 会员版**。底部模型栏可能仍显示 DeepSeek 或「请选择模型」，无需切到 Google API。要恢复自选主模型，新建会话选回「协作模式」。

Neon High 使用本机 Antigravity 登录，Codex 与 DeepSeek Flash 分别使用原有授权和 API。只接收文字任务。可在空目录试用以下指令。

> 让 Codex 在当前目录新建 cost.py，实现 total(base, qty) 并验证 12 乘 3 和 12 乘 0。再让 DeepSeek 只读复核文件里的断言。你负责汇总两份结果，失败就告诉我。

## 安装方式二选一

准备好 Git、npm 和 DSH 命令行。先下载仓库，检查 DSH 版本。

```sh
git clone https://github.com/KRATSZ/dsh-collab-mode.git
cd dsh-collab-mode
dsh --version
```

### 用 GPT-6.3 Astra 写代码

脚本仅支持 **DSH 0.4.0-rc.1**，已在 macOS 实测。先登录支持 `gpt-6.3-astra` 的 Codex 账号。首次运行两行，以后只运行第二行。

```sh
sh scripts/setup-astra63.sh
dsh --profile collab-astra63
```

脚本新建独立 Web 配置，默认进入协作模式。**6.3 用于 Codex 子助手**，主模型仍可选 DeepSeek。脚本只在新配置里将官方插件自带的 Codex 升至 `0.180.0`，启用工作区写入。[配置细节与排错](https://github.com/KRATSZ/dsh-collab-mode/blob/main/docs/ASTRA63.md)

### 装到现有桌面版或 Web 版

桌面版先启动一次再完全退出，使用桌面应用提供的 `dsh` 命令。Web 版将下方的 `desktop` 换成 `web`。

```sh
npm pack
dsh plugin --profile desktop add -w ./dsh-collab-mode-0.2.0-rc.2.tgz
```

重启 DSH，新建会话，选择「协作模式」。要用 Codex，请在插件页启用官方「Codex 子智能体」。旧版 `codex-native` 设置不会自动迁移。

## 试一下

在临时项目里发给主助手这句话。

> 只让 Codex 新建 result.txt，写入 READY。你读回文件验收，失败就报告，别改派。

看到 `subagent_codex` 完成通知后，打开 `result.txt` 确认内容。等待超时时先查进度，避免重复派活。

卸载普通版用 `dsh plugin --profile desktop remove -w dsh-collab-mode`，官方 Codex 插件会保留。[设计与测试](docs/WHY.md)
