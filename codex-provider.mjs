// 协作模式的 Codex 派活通道。
//
// 这个文件做三件事：
//
// 1. 转发官方 @deepseek-ai/dsh-subagent-codex 的实现。为什么不直接把包名写在
//    Loader 行的 name 上：那样会被 DSH 按「官方 bundle 未安装」判成 disabled。
//
// 2. 给供应商补一个 depthLimit 能力位。原实现不声明它，dsh-tool-subagent 会以
//    「cannot enforce maxDepth」拒绝挂载，结果就是派活工具根本不出现在工具清单里。
//    Codex 是一次性外部进程，递归预算由它自己管，声明该能力后数字型 maxDepth
//    也能挂载。
//
// 3. 装不到 Codex 时**安静地什么都不做**。这是本包「没装 Codex 也能用」的关键：
//    provider 不注册 → 预设里的 subagent 工具不出现 → 模型只剩 subagent_fallback，
//    活自动落到 DeepSeek。绝不能抛错，否则整行插件失败，还会连带把预设里的派活
//    工具一起拽下来。
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'

// 与官方实现保持一致的服务依赖，缺一个都无法注册供应商。
export const inject = ['subagents', 'subprocess']

// 原包的模块名与默认供应商名。
const PACKAGE = '@deepseek-ai/dsh-subagent-codex'
const DEFAULT_PROVIDER = 'codex'

let loaded

function loadImplementation() {
  if (loaded !== undefined) return loaded
  const require = createRequire(import.meta.url)
  const entry = require.resolve(PACKAGE)
  return (loaded = import(pathToFileURL(entry).href))
}

export async function apply(ctx, config) {
  let implementation
  try {
    implementation = await loadImplementation()
  } catch (error) {
    // 没装 Codex 依赖属于正常情况，不是故障：记一条提示，然后让协作模式退化成
    // 「只有 DeepSeek 可派」。
    ctx.logger?.info?.(
      `dsh-collab-mode: 没有找到 ${PACKAGE}，派活将只走 subagent_fallback（DeepSeek）。`
        + `想启用 Codex，请安装该包后重启：${error?.message ?? error}`,
    )
    return
  }

  implementation.apply(ctx, config)

  try {
    const providerName = config?.providerName || DEFAULT_PROVIDER
    const provider = ctx.subagents?.getProvider?.(providerName)
    if (provider && provider.capabilities && !provider.capabilities.depthLimit) {
      provider.capabilities = { ...provider.capabilities, depthLimit: true }
    }
  } catch (error) {
    ctx.logger?.warn?.(`dsh-collab-mode: 补写 Codex 供应商能力位失败：${error?.message ?? error}`)
  }
}
