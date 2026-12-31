import { createServer } from 'node:http'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import pkg from '../package.json' with { type: 'json' }

const tools = ['codex', 'deepseek'].map((worker, index) => ({
  name: 'dispatch_' + worker,
  description:
    'Delegate one bounded task to ' +
    (index ? 'DeepSeek Flash (analysis, review or alternate solution)' : 'Codex (implementation and tests)') +
    ' in the current DSH workspace. Waits for the real result. Never retry a cancelled or rejected action.',
  inputSchema: {
    type: 'object',
    properties: {
      task: { type: 'string', description: 'Self-contained task including scope and acceptance criteria' },
    },
    required: ['task'],
    additionalProperties: false,
  },
}))

// One temporary MCP server per live ACP conversation. No global MCP edits.
export async function serveTeam(delegate) {
  const secret = randomBytes(32).toString('hex')
  const server = createServer(async (req, res) => {
    const end = (code, data) => {
      res.writeHead(code, { 'Content-Type': 'application/json' })
      res.end(data && JSON.stringify(data))
    }
    if (req.headers.origin || req.url !== '/mcp' || req.headers.authorization !== 'Bearer ' + secret)
      return end(403)
    if (req.method !== 'POST') return end(405)
    try {
      let body = ''
      for await (const chunk of req.setEncoding('utf8')) {
        body += chunk
        if (body.length > 65536) return end(413)
      }
      const { id, method, params } = JSON.parse(body)
      const ok = (result) => end(200, { jsonrpc: '2.0', id, result })
      if (id === undefined) return end(202)
      if (method === 'initialize')
        return ok({
          protocolVersion: params.protocolVersion,
          capabilities: { tools: {} },
          serverInfo: { name: 'dsh_team', version: pkg.version },
        })
      if (method === 'ping') return ok({})
      if (method === 'tools/list') return ok({ tools })
      if (method === 'tools/call' && tools.some((t) => t.name === params.name)) {
        const task = params.arguments?.task
        try {
          if (typeof task !== 'string' || !task.trim() || task.length > 20000) throw Error('Invalid task')
          const result = await delegate(params.name.slice('dispatch_'.length), task)
          return ok({ isError: !result.ok, content: [{ type: 'text', text: JSON.stringify(result) }] })
        } catch (e) {
          return ok({
            isError: true,
            content: [{ type: 'text', text: '派活失败，停止并报告：' + safeError(e) }],
          })
        }
      }
      end(200, { jsonrpc: '2.0', id, error: { code: -32601, message: 'Unknown method' } })
    } catch {
      if (!res.headersSent) end(400)
    }
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return {
    config: {
      name: 'dsh_team',
      type: 'http',
      url: 'http://127.0.0.1:' + server.address().port + '/mcp',
      headers: [{ name: 'Authorization', value: 'Bearer ' + secret }],
    },
    close() {
      server.close()
      server.closeAllConnections()
    },
  }
}

export function safeError(e) {
  return String(e?.message ?? e)
    .replace(/https?:\S+|Bearer\s+\S+|[\w.-]{42,}/gi, '…')
    .slice(0, 300)
}

export function visibleText(blocks) {
  return blocks
    .filter((b) => b.type === 'text')
    .map((b) => b.text)
    .join('\n')
}

export async function dispatch(ctx, parent, worker, task, signal) {
  signal.throwIfAborted()
  const deep = worker === 'deepseek'
  if (!deep && worker !== 'codex') throw Error('Unknown worker')
  const activation = await ctx.subagents.startActivation({
    provider: deep ? 'spawn' : 'codex',
    parent,
    signal,
    delivery: 'caller',
    label: deep ? 'Neon → DeepSeek' : 'Neon → Codex',
    prompt: [
      {
        type: 'text',
        text:
          '你是受派子助手。只完成以下任务，把结果写入最终回答。系统自动转交，禁止 send_message、转派及另启助手。\n' +
          task,
      },
    ],
    ...(deep
      ? {
          agentOptions: { provider: 'deepseek-official', model: 'deepseek-flash' },
          agentPreset: 'collab',
          maxDepth: ctx.subagents.resolveMaxDepth(),
        }
      : {}),
  })
  let disposal
  const dispose = () => (disposal ??= activation.dispose())
  const cancel = () => void dispose().catch(() => {})
  signal.addEventListener('abort', cancel, { once: true })
  try {
    signal.throwIfAborted()
    const result = await activation.result
    const text = visibleText(result.output)
    return {
      worker,
      ok: result.stopReason === 'completed' && Boolean(text.trim()),
      status: result.stopReason,
      reply: text.slice(0, 24000),
      ...(text.length > 24000 ? { truncated: true } : {}),
      ...(result.diagnostic ? { diagnostic: safeError(result.diagnostic) } : {}),
    }
  } finally {
    signal.removeEventListener('abort', cancel)
    await dispose()
  }
}
