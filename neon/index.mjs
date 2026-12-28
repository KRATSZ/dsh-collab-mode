import { accessFor } from './permissions.mjs'
import { Commander, model } from './commander.mjs'
import { dispatch, safeError } from './team.mjs'

export const name = 'neon-commander'
export const inject = [
  'agentPresets',
  'agents',
  'workingDirectory',
  'subagents',
  'llm',
  'permissionPresets',
  'approval',
]
const preset = 'collab-neon'
const route = 'antigravity-acp'

// DSH is a UI for one autonomous ACP conversation, never an inference API.
// Only admit new user turns from this preset. No system history, tool schemas,
// assistant messages, auxiliary requests or raw model calls go to agy.
export function apply(ctx) {
  const live = new Map()
  const ready = new Map()
  function selected(agent) {
    return agent && ctx.agentPresets.composedPreset(agent.ctx) === preset
  }
  ctx.on('agent/status', ({ agent, status }) => {
    if (status === 'running' && selected(agent)) agent.model.select({ provider: route, model })
  })
  ctx.on('agent/pre-step', async ({ agent, messages, signal, modelSelection }, next) => {
    if (!selected(agent)) return next()
    // DSH spawn can also post a relay after its MCP result already reached Neon.
    // Settle that inbox claim without feeding a second turn or user instruction.
    if (!messages.some((m) => m.source.kind === 'user')) return { kind: 'enter', messages: [] }
    if (modelSelection.provider !== route || modelSelection.model !== model)
      throw Error('Neon 路由未就绪，已停止，未切到 API')
    const decision = await next()
    if (decision.kind === 'enter' && messages.length) {
      const blocks = messages.filter((m) => m.source.kind === 'user').flatMap((m) => m.content)
      const text = blocks
        .filter((b) => b.type === 'text')
        .map((b) => b.text)
        .join('\n')
      ready.set(agent.id, { agent, signal, text, unsupported: blocks.some((b) => b.type !== 'text') })
    }
    return decision
  })
  ctx.on('llm/stream', (options, next) => {
    if (options.provider !== route) return next()
    const ticket = ready.get(options.sessionId)
    if (options.purpose || !ticket || ticket.signal !== options.signal || !selected(ticket.agent)) {
      throw Error('Neon 只接收协作模式中的用户请求')
    }
    ready.delete(options.sessionId)
    return display(ticket)
  })

  async function* display({ agent, signal, text, unsupported }) {
    yield { type: 'block-start', index: 0, blockType: 'text' }
    let content = ''
    const chunks = []
    let wake,
      done = false,
      failure
    function send(delta) {
      if (delta) {
        chunks.push(delta)
        wake?.()
      }
    }
    async function run() {
      if (unsupported || !text?.trim()) throw Error('请直接输入文字任务，暂不支持附件')
      const cwd = await ctx.workingDirectory.ensure(agent, signal)
      let client = live.get(agent)
      if (!client || client.closed || client.cwd !== cwd || !client.access.current()) {
        client?.close()
        client = new Commander(
          cwd,
          (worker, task, abort) => dispatch(ctx, agent, worker, task, abort),
          agent.id,
          accessFor(ctx, agent),
        )
        live.set(agent, client)
      }
      await client.ask(text, signal, send)
    }
    const work = run()
      .catch((e) => {
        failure = safeError(e)
      })
      .finally(() => {
        done = true
        wake?.()
      })
    while (!done || chunks.length) {
      if (!chunks.length)
        await new Promise((resolve) => {
          wake = resolve
        })
      while (chunks.length) {
        const delta = chunks.shift()
        content += delta
        yield { type: 'text-delta', index: 0, text: delta }
      }
    }
    await work
    yield { type: 'block-end', index: 0, block: { type: 'text', text: content } }
    if (failure || !content.trim()) {
      yield {
        type: 'finish',
        reason: {
          kind: 'error',
          failure: { code: 'NEON_ACP_ERROR', message: failure || 'Neon 未返回内容' },
        },
      }
    } else yield { type: 'finish', reason: { kind: 'stop' } }
  }
  ctx.on('session/event', (session, event) => {
    if (!['sandbox/mode', 'approval/policy', 'permission/preset'].includes(event.type)) return
    for (const [agent, client] of live) {
      if (agent.session === session) client.close(Error('访问模式已改变，请重新发送任务'))
    }
  })
  ctx.on('agent/disposed', ({ agent }) => {
    ready.delete(agent.id)
    live.get(agent)?.close()
    live.delete(agent)
  })
  ctx.on('dispose', () => {
    for (const c of live.values()) c.close()
    live.clear()
    ready.clear()
  })
}
