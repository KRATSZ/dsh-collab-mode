import { accessFor } from './permissions.mjs'
import { Commander } from './commander.mjs'
import { dispatch, safeError } from './team.mjs'

import { catalog, memberSelection, route } from './catalog.mjs'
import { handoff, installAlias, isCollab, memberMetadata, registerModels } from './models.mjs'

export const name = 'dsh-collab-mode'
export const inject = [
  'agentPresets',
  'typert',
  'agents',
  'workingDirectory',
  'subagents',
  'llm',
  'permissionPresets',
  'approval',
]

// Never expose an inference endpoint. One admitted user step grants exactly
// one stream for that agent, signal and selected subscription model.
export function apply(ctx) {
  const live = new Map()
  const ready = new Map()
  const list = catalog()
  function selected(agent) {
    return (
      agent &&
      agent.session?.header?.origin !== 'subagent' &&
      isCollab(ctx.agentPresets.composedPreset(agent.ctx))
    )
  }
  installAlias(ctx)
  ctx.llm?.registerAdapter([route], memberMetadata(list))
  ctx.on('agent/status', ({ agent, status }) => {
    if (status === 'idle') ready.delete(agent.id)
  })
  ctx.on('agent/pre-step', async ({ agent, messages, signal, modelSelection }, next) => {
    if (modelSelection?.provider !== route || !selected(agent)) return next()
    // A worker may also post a relay after its MCP result was delivered.
    if (!messages.some((m) => m.source.kind === 'user')) return { kind: 'enter', messages: [] }
    const previous = agent.session.requestHeader()?.config?.provider
    const decision = await next()
    if (decision.kind === 'enter' && decision.messages.length && !signal.aborted) {
      const input = decision.messages.filter((m) => m.source.kind === 'user')
      if (!input.length) return decision
      const blocks = input.flatMap((m) => m.content)
      const text = blocks
        .filter((b) => b.type === 'text')
        .map((b) => b.text)
        .join('\n')
      ready.set(agent.id, {
        agent,
        signal,
        text,
        selection: modelSelection,
        unsupported: blocks.some((b) => b.type !== 'text'),
        bridge: previous && previous !== route ? new Set(input.map((m) => m.id)) : undefined,
      })
    }
    return decision
  })
  ctx.on('llm/stream', (options, next) => {
    if (options.provider !== route) return next()
    const ticket = ready.get(options.sessionId)
    if (
      options.purpose ||
      !ticket ||
      ticket.signal !== options.signal ||
      ticket.selection.model !== options.model ||
      !selected(ticket.agent)
    ) {
      throw Error('会员模型只接收协作模式中的用户请求')
    }
    ready.delete(options.sessionId)
    if (ticket.bridge) ticket.text = handoff(options.messages, ticket.bridge) + ticket.text
    return display(ticket)
  })

  async function* display({ agent, signal, text, unsupported, selection }) {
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
      const target = memberSelection(await list(), selection)
      signal.throwIfAborted()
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
      await client.ask(text, signal, send, target)
    }
    const work = run()
      .catch((e) => {
        failure = safeError(e)
        if (/quota|resource.exhausted|rate.limit|429/i.test(failure)) {
          failure = '会员模型限额。请在模型菜单切换其他模型后重发，未自动调用 API'
          void list(true)
        }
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
          failure: {
            code: 'NEON_ACP_ERROR',
            message: failure || '会员模型未返回内容。请查看额度，或切换其他模型后重发',
          },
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
  if (ctx.typert) return registerModels(ctx, list, selected)
}
