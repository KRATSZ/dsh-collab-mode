import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'

const exec = promisify(execFile)
export const route = 'antigravity-acp'
const local = join(homedir(), '.local/bin/agy')

export function agy() {
  const env = { ...process.env }
  for (const k of Object.keys(env))
    if (/API_KEY|TOKEN|SECRET|PASSWORD|CREDENTIAL|VERTEX|^GEMINI_|^ANTIGRAVITY_|^GOOGLE_CLOUD/.test(k))
      delete env[k]
  return { binary: existsSync(local) ? local : 'agy', env }
}

async function query(...args) {
  const { binary, env } = agy()
  const { stdout } = await exec(binary, ['--no-server', ...args], {
    env,
    timeout: 12000,
    windowsHide: true,
    maxBuffer: 1024 * 1024,
  })
  return stdout
}

// agy models uses one tab-separated row per model/effort pair. ACP accepts
// the model id and thought_level separately. Orchestrators have no effort.
export function parseModels(text) {
  const models = new Map()
  const order = ['minimal', 'low', 'medium', 'high', 'xhigh', 'max']
  for (const row of text.split(/\r?\n/)) {
    const [raw, label] = row.trim().split('\t')
    if (!label || !/^[a-zA-Z0-9._-]{1,160}$/.test(raw)) continue
    const suffix = raw.split('-').at(-1)
    const effort = order.includes(suffix) && label.toLowerCase().endsWith(' (' + suffix + ')')
    const id = effort ? raw.slice(0, -suffix.length - 1) : raw
    const name = effort ? label.slice(0, -suffix.length - 3) : label
    if (!models.has(id)) models.set(id, { id, name, levels: new Set() })
    if (effort) models.get(id).levels.add(suffix)
  }
  return Array.from(models.values(), ({ id, name, levels }) => {
    const efforts = order
      .filter((k) => levels.has(k))
      .map((k) => ({ id: k, name: k[0].toUpperCase() + k.slice(1) }))
    const defaultEffort = levels.has('high') ? 'high' : efforts[0]?.id
    return { id, name, ...(efforts.length && { reasoning: { efforts, defaultEffort } }) }
  })
}

export function parseUsage(text) {
  const groups = JSON.parse(text)?.command?.data?.groups ?? []
  return groups.map(({ description = '', buckets = [] }) => ({
    names: description.replace(/^.*?:\s*/, '').split(/,\s*/),
    buckets: buckets
      .filter((b) => Number.isFinite(b.remaining_fraction))
      .map((b) => ({
        window: b.window,
        remaining: b.remaining_fraction,
        reset: b.reset_time,
      })),
  }))
}

// Shares outstanding requests across tabs, including when agy is unavailable.
function cached(read, ttl) {
  let value,
    until = 0,
    job
  return async (refresh = false) => {
    if (job) return job
    if (!refresh && Date.now() < until) return value
    job = read()
      .then((data) => {
        until = Date.now() + ttl
        return (value = data)
      })
      .catch(() => {
        until = Date.now() + 15000
        return (value = [])
      })
      .finally(() => {
        job = undefined
      })
    return job
  }
}

export function catalog(run = query) {
  const models = cached(async () => parseModels(await run('models')), 300000)
  const usage = cached(async () => parseUsage(await run('usage', '--json')), 60000)
  return async (refresh = false) => {
    const [available, groups] = await Promise.all([models(refresh), usage(refresh)])
    // Never show a cached 0% after reset or assume the account refilled.
    // Evaluate on every read so selection and the picker see the same windows.
    const now = Date.now()
    return available.map((model) => ({
      ...model,
      quota:
        groups
          .find((g) => g.names.includes(model.name))
          ?.buckets.filter((b) => !(Date.parse(b.reset) <= now)) ?? [],
    }))
  }
}

export function memberSelection(models, selection) {
  const item = models.find((m) => m.id === selection.model)
  if (!item) throw Error('会员模型不可用，请检查 agy 登录状态或在模型菜单选择其他模型')
  const reasoningEffort = selection.reasoningEffort ?? item.reasoning?.defaultEffort
  if (reasoningEffort !== undefined && !item.reasoning?.efforts.some((e) => e.id === reasoningEffort))
    throw Error('该模型不支持这个思考档位，请重新选择')
  const exhausted = item.quota?.find((b) => b.remaining <= 0)
  if (exhausted) {
    const reset = Date.parse(exhausted.reset)
    const when = Number.isFinite(reset) ? '，预计 ' + new Date(reset).toLocaleString('zh-CN') + ' 恢复' : ''
    throw Error(item.name + ' 会员额度已用完' + when + '。请在下方切换其他模型后重发，未自动调用 API')
  }
  return { provider: route, model: item.id, ...(reasoningEffort && { reasoningEffort }) }
}

// agy may finish with end_turn after sending a quota error as ordinary
// text. Hold only a possible terminal notice, even across ACP chunks.
export function memberOutput(emit) {
  let tail = ''
  let lineStart = true
  const prefix = 'individual quota reached.'
  const notice =
    /^(?:⚠\uFE0F?\s*)?Individual quota reached\. Please upgrade your subscription to increase your limits\. Resets in ((?:\d+[dhms])+)[.]?$/i
  return {
    write(delta) {
      if (!delta) return
      tail += delta
      const start = tail.trimEnd().lastIndexOf('\n') + 1
      if (start) {
        emit(tail.slice(0, start))
        tail = tail.slice(start)
        lineStart = true
      }
      if (lineStart && tail.length <= 300) {
        const candidate = tail
          .trimStart()
          .replace(/^⚠\uFE0F?\s*/, '')
          .toLowerCase()
        if (prefix.startsWith(candidate) || candidate.startsWith(prefix)) return
      }
      // Chunk boundaries are not line breaks. A quoted example can arrive
      // in its own chunk after the first half of the line has been emitted.
      lineStart = /\n\s*$/.test(tail)
      emit(tail)
      tail = ''
    },
    finish() {
      const match = notice.exec(tail.trim())
      if (!match) {
        if (tail) emit(tail)
        return
      }
      const delay = match[1].replace(/[dhms]/g, (unit) => ({ d: '天', h: '小时', m: '分', s: '秒' })[unit])
      return (
        '会员额度已用完，预计 ' +
        delay +
        '后恢复。请核对已完成的操作，在下方切换其他模型后继续，未自动调用 API'
      )
    },
  }
}
