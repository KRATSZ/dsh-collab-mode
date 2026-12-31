# DeepSeek Harness 协作模式

**小事直接做，编程交给 Codex，主助手负责验收。** 主模型由你选。需要追问或 Codex 不可用时，可让 DeepSeek Flash 接手，需配置 DeepSeek 官方 API 密钥。

当前版本 **0.3.1**，适配 DSH 0.4。仍在用 DSH 0.3 请保留 [协作模式 0.1.2](https://github.com/KRATSZ/dsh-collab-mode/tree/3a7a3e891d24564f8d34c5221d4d518a1db457a1)。

## 在同一个聊天里换模型

选择 **协作模式**，点输入框下方的模型名，再点 **模型**。可以搜索已配置的 API 和带「会员」标识的 Antigravity 模型。切换只影响当前会话，等当前任务完成或停止后再切。其他会话和全局默认值保持原样。

- **有 Antigravity 会员** 时，先在本机登录官方 `agy`。模型和思考档位按账号加载。菜单内可以查看剩余额度、刷新，悬停可看服务商返回的重置时间。
- **会员限额** 时，手动选另一个有额度的模型或 API，再重发未完成的请求。不会自动切到收费 API。多个模型可能共用一份额度。
- **只用 API** 时，无需安装 `agy`。会员线路目前仅支持文字。切入会员时会带上最近几条对话文字，切回 API 时由 Harness 按原有规则传递对话。请留意选定服务商的数据范围和计费。

Codex 和 DeepSeek Flash 仍按各自的授权工作。插件不额外限制每轮派活总数和执行时长。DSH 的并发名额、目标轮数和服务商额度照常生效。[会员使用说明与限制](neon/README.md)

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

以前装过独立会员插件 `dsh-neon-commander` 的用户，先运行 `dsh plugin --profile desktop remove -w dsh-neon-commander`。保留原会话文件和 `neon-commander` 会话映射。旧聊天顶部可能仍显示原编号 `collab-neon`，可以直接在其中切换模型。

```sh
npm pack
dsh plugin --profile desktop add -w ./dsh-collab-mode-0.3.1.tgz
```

重启 DSH，新建会话，选择「协作模式」。要用 Codex，请在插件页启用官方「Codex 子智能体」。旧版 `codex-native` 设置不会自动迁移。

## 试一下

在临时项目里发给主助手这句话。

> 只让 Codex 新建 result.txt，写入 READY。你读回文件验收，失败就报告，别改派。

看到 `subagent_codex` 完成通知后，打开 `result.txt` 确认内容。等待超时时先查进度，避免重复派活。

卸载用 `dsh plugin --profile desktop remove -w dsh-collab-mode`，官方 Codex 插件会保留。[设计与测试](docs/WHY.md)
