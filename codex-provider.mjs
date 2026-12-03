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
// 官方 Config 的默认值，包装层不导出 Config 时必须自己补。
const DEFAULT_DISPOSE_GRACE_MS = 3000
// registry 的 latest 标签停在旧的 0.0.1-rc.1（另一套结构），提示里必须给确切版本。
const RECOMMENDED_VERSION = '0.2.2-rc.5'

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
        + `想启用 Codex，请安装 ${PACKAGE}@${RECOMMENDED_VERSION} 后重启。`
        + `（npm 的 latest 标签仍指向旧的 0.0.1-rc.1，装它不兼容。）`
        + `底层原因：${error?.message ?? error}`,
    )
    return
  }

  // 官方实现的 Config 带默认值（disposeGraceMs 3000 等），但这个包装层不再导出
  // Config（它要等依赖加载后才知道），于是那些默认值不会自动填。缺了
  // disposeGraceMs，官方 apply 会直接抛错、供应商注册不上——装了 Codex 的人反而
  // 用不了。这里显式补齐，并允许调用方覆盖。
  try {
    await implementation.apply(ctx, { disposeGraceMs: DEFAULT_DISPOSE_GRACE_MS, ...config })
  } catch (error) {
    ctx.logger?.warn?.(
      `dsh-collab-mode: Codex 供应商注册失败，派活将只走 subagent_fallback：${error?.message ?? error}`,
    )
    return
  }

  // maxDepth: provider-managed 时 dsh-tool-subagent 并不检查这项能力，补它属于
  // 保险：将来若有人把 maxDepth 改成数字，这条能让工具照常挂载。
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
