# DeepSeek Harness 协作模式

**小事直接做，编程交给 Codex，主助手负责验收。** 主模型由你选。需要追问或 Codex 不可用时，可让 DeepSeek Flash 接手，需配置 DeepSeek 官方 API 密钥。

当前版本 **0.2.0-rc.1**，适配 DSH 0.4。仍在用 DSH 0.3 请保留 [协作模式 0.1.2](https://github.com/KRATSZ/dsh-collab-mode/tree/3a7a3e891d24564f8d34c5221d4d518a1db457a1)。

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
dsh plugin --profile desktop add -w ./dsh-collab-mode-0.2.0-rc.1.tgz
```

重启 DSH，新建会话，选择「协作模式」。要用 Codex，请在插件页启用官方「Codex 子智能体」。旧版 `codex-native` 设置不会自动迁移。

## 试一下

在临时项目里发给主助手这句话。

> 只让 Codex 新建 result.txt，写入 READY。你读回文件验收，失败就报告，别改派。

看到 `subagent_codex` 完成通知后，打开 `result.txt` 确认内容。等待超时时先查进度，避免重复派活。

卸载普通版用 `dsh plugin --profile desktop remove -w dsh-collab-mode`，官方 Codex 插件会保留。[设计与测试](docs/WHY.md)
