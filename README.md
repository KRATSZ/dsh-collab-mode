# 协作模式 · DeepSeek Harness 0.4

**小事直接做，大事交给执行者，主助手负责验收。** 主模型由你选。安装包只增加一个预设，无运行时依赖。

| 你要做的事 | 谁来做 |
| --- | --- |
| 查资料、改一两行、跑一条命令 | 主助手直接做 |
| 实现功能、修错误、写测试 | 优先交给已启用的官方 Codex，自己选方法、修小错、复测 |
| 没有 Codex、明确启动失败，或要反复讨论 | 主助手可交给 DeepSeek Flash，后续可追加消息 |
| 运行中断、等待超时 | 先查原任务和改动。确认停止后只接手剩余工作，避免两人改同一批文件 |

这是 **0.2.0-rc.1 候选版**，面向 DSH 0.4，从 [0.4.0-rc.1](https://github.com/deepseek-ai/deepseek-harness/releases/tag/dsh-v0.4.0-rc.1) 开始。仍用 DSH 0.3 的用户请保留 [协作模式 0.1.2](https://github.com/KRATSZ/dsh-collab-mode/tree/3a7a3e891d24564f8d34c5221d4d518a1db457a1)。

## 安装

桌面版先打开一次应用完成初始化，再完全退出。使用桌面应用提供的 dsh 命令，在仓库根目录执行以下两步。Web 版将 desktop 换成 web。

```sh
npm pack
dsh plugin --profile desktop add -w ./dsh-collab-mode-0.2.0-rc.1.tgz
```

重启 DSH，新建会话，在模式菜单选择「协作模式」。如果提示 desktop 由 Electron 独占管理，请切换到桌面应用安装的 dsh 命令。独立 npm CLI 只能用于这里的 Web 版安装。

- **只用 DeepSeek**　配置好 DeepSeek 官方 API，供备用助手使用。主模型仍可选别的模型。
- **优先交给 Codex**　在同一配置的插件页启用官方「Codex 子智能体」，并确认本机 Codex 能正常使用。模型和权限由官方插件及本机设置决定。本包不下载 Codex，不关闭沙箱。
- **从 0.1.x 升级**　原来的 `codex-native` 覆盖不会自动迁移。只装过旧包或本地链接的用户，需另行启用与 DSH 同版本的官方插件。需要自定义模型或权限时，按[官方配置说明](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.4.0-rc.1/packages/subagent/subagent-codex/README.zh.md)配置 `subagent-codex`。官方插件可能同时在其他模式提供工具，协作模式不会替你全局关闭它。

## 怎么确认

新建一个临时项目，试试「给这个函数补一个边界测试，自己修好并告诉我测试结果」。启用 Codex 时看是否调用 `subagent_codex`。关闭它后另开会话，检查是否改用 `subagent_fallback`。

派活、改派和防重派由提示词引导。请核对实际改动与测试结果。收到启动回执只代表已接单。未登录、配额不足等错误也可能在接单后才出现。用户取消或权限被拒时应停止。

卸载用 `dsh plugin --profile desktop remove -w dsh-collab-mode`。这不会卸载独立的官方 Codex 插件。

[设计取舍与测试范围](docs/WHY.md)
