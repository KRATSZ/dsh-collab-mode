import { accessFor } from '../neon/permissions.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { allowedTool, Commander } from '../neon/commander.mjs'
import { apply } from '../neon/index.mjs'
import { serveTeam, dispatch } from '../neon/team.mjs'

test('identify dedicated team tools separately from native commands and unrelated MCP', () => {
  const t = {
    kind: 'execute',
    name: 'call_mcp_tool',
    title: 'MCP Tool dispatch_codex',
    args: { ServerName: 'dsh_team', ToolName: 'dispatch_codex' },
  }
  assert.ok(allowedTool(t))
  assert.ok(!allowedTool({ ...t, name: 'run_command' }))
  assert.ok(!allowedTool({ ...t, args: { ...t.args, ServerName: 'foreign' } }))
  assert.ok(!allowedTool({ ...t, title: 'MCP Tool delete', args: { ...t.args, ToolName: 'delete' } }))
})

test('MCP is authenticated, isolated on loopback, and not a generic model/command endpoint', async (t) => {
  const seen = []
  const team = await serveTeam(async (name, task) => {
    seen.push([name, task])
    return { ok: true, reply: 'ok' }
  })
  t.after(() => team.close())
  const url = team.config.url
  assert.equal(new URL(url).hostname, '127.0.0.1')
  function call(name, headers = {}) {
    return fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        id: 1,
        jsonrpc: '2.0',
        method: 'tools/call',
        params: { name, arguments: { task: 'read' } },
      }),
    })
  }
  const headers = { Authorization: team.config.headers[0].value }
  assert.equal((await call('dispatch_codex')).status, 403)
  assert.equal((await call('dispatch_codex', { ...headers, Origin: 'https://example.org' })).status, 403)
  assert.ok((await (await call('unknown', headers)).json()).error)
  assert.equal((await (await call('dispatch_deepseek', headers)).json()).result.isError, false)
  assert.deepEqual(seen, [['deepseek', 'read']])
})

test('existing DSH presets, other models and auxiliary calls stay isolated', async () => {
  const hooks = {}
  const agent = {
    ctx: {},
    model: {
      select() {
        assert.fail('unexpected model change')
      },
    },
  }
  apply({
    on: (k, fn) => {
      hooks[k] = fn
    },
    agentPresets: { composedPreset: () => 'collab' },
  })
  hooks['agent/status']({ agent, status: 'running' })
  assert.equal(await hooks['agent/pre-step']({ agent }, () => 1), 1)
  assert.equal(
    hooks['llm/stream']({ provider: 'google' }, () => 2),
    2,
  )
  assert.throws(() => hooks['llm/stream']({ provider: 'antigravity-acp', purpose: 'title' }, () => 3))
})

test('cancellation releases the DSH activation and does not route elsewhere', async () => {
  const abort = new AbortController()
  const box = Promise.withResolvers()
  let calls = 0
  const ctx = {
    subagents: {
      startActivation: async (spec) => {
        calls++
        assert.equal(spec.provider, 'codex')
        assert.equal(spec.delivery, 'caller')
        return {
          dispose: async () => box.resolve({ stopReason: 'aborted', output: [] }),
          result: box.promise,
        }
      },
    },
  }
  const work = dispatch(ctx, {}, 'codex', 'one', abort.signal)
  await Promise.resolve()
  abort.abort()
  assert.equal((await work).ok, false)
  assert.equal(calls, 1)
})

test('a cancelled ACP session cannot accept a stale request', async () => {
  const c = new Commander('/tmp', () => assert.fail('unexpected job'), 'test')
  c.close()
  assert.throws(() => c.write({}), /断开/)
  const a = new AbortController()
  a.abort()
  await assert.rejects(c.ask('hi', a.signal, () => {}))
})

test('an extra DeepSeek relay after MCP delivery never starts another command', async () => {
  const hooks = {}
  const agent = { ctx: {}, id: 'parent', model: { select() {} } }
  apply({
    on: (k, fn) => {
      hooks[k] = fn
    },
    agentPresets: { composedPreset: () => 'collab-neon' },
  })
  for (const kind of ['agent-message', 'subagent-settled']) {
    const decision = await hooks['agent/pre-step']({ agent, messages: [{ source: { kind } }] }, () =>
      assert.fail('not user input'),
    )
    assert.deepEqual(decision, { kind: 'enter', messages: [] })
  }
})

test('the Neon bundle installs alongside collab and can be removed independently', async (t) => {
  const { execFileSync } = await import('node:child_process')
  const { mkdtempSync, rmSync, existsSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const home = mkdtempSync(join(tmpdir(), 'neon-preset-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const root = join(import.meta.dirname, '..')
  const options = { cwd: root, env: { ...process.env, DSH_HOME: home }, encoding: 'utf8', timeout: 90000 }
  const dsh = (...args) => execFileSync('dsh', args, options)
  const dump = () => dsh('--profile', 'web', '--dump-config')
  const pack = (cwd) => {
    const args = ['pack', '--json', '--ignore-scripts', '--pack-destination', home]
    const [pkg] = JSON.parse(execFileSync('npm', args, { ...options, cwd }))
    return join(home, pkg.filename)
  }
  const add = (cwd) =>
    dsh('plugin', '--profile', 'web', 'add', '-w', pack(cwd), '--offline', '--ignore-scripts')
  dump()
  assert.ok(existsSync(join(home, 'profiles/web/package.json')))
  add(root)
  const original = dump()
  assert.match(original, /^    id: collab$/m)
  add(join(root, 'neon'))
  const combined = dump()
  assert.ok(combined.startsWith(original))
  assert.deepEqual(combined.slice(original.length).match(/^- id: .+$/gm), [
    '- id: neon-commander',
    '- id: preset-collab-neon',
  ])
  assert.match(combined, /^    name: 协作模式 · Neon 会员版$/m)
  dsh('plugin', '--profile', 'web', 'remove', '-w', 'dsh-neon-commander')
  assert.equal(dump(), original)
})

function permissionsFixture(initial, decision) {
  const session = {}
  const state = { mode: initial, requests: [] }
  const ctx = {
    permissionPresets: {
      current(s) {
        assert.equal(s, session)
        return state.mode
      },
      resolve(name) {
        return { sandbox: name, approval: name === 'danger-full-access' ? 'never' : 'ask' }
      },
    },
    approval: {
      request: async (spec) => {
        state.requests.push(spec)
        return decision
      },
    },
  }
  const access = accessFor(ctx, { session })
  const client = new Commander('/tmp', () => {}, 'permissions-test', access)
  client.id = 'example-session'
  client.turn = {
    signal: client.stop.signal,
    send: (text) => {
      state.notice = text
    },
  }
  client.write = ({ result }) => {
    state.reply = result.outcome
  }
  state.request = async (tool, options = {}) => {
    await client.permission(1, {
      sessionId: client.id,
      toolCall: tool,
      options: [
        { kind: 'allow_always', optionId: 'forever' },
        { kind: 'allow_once', optionId: 'one' },
      ],
      ...options,
    })
    return state.reply
  }
  return state
}

const command = { kind: 'execute', name: 'run_command', args: { CommandLine: 'wc -c method.txt' } }
test('full access grants native commands and file edits once, not unrelated MCP servers', async () => {
  const s = permissionsFixture('danger-full-access', 'rejected')
  for (const tool of [command, { kind: 'edit', name: 'write_to_file' }])
    assert.deepEqual(await s.request(tool), { outcome: 'selected', optionId: 'one' })
  assert.equal(s.requests.length, 0)
  assert.equal(
    (await s.request({ kind: 'execute', name: 'call_mcp_tool', args: { ServerName: 'external' } })).outcome,
    'cancelled',
  )
  assert.equal(s.requests.length, 1)
})

test('restricted modes ask DSH, respect rejection, and do not suppress later approvals', async () => {
  const s = permissionsFixture('workspace-write', 'allowed-once')
  assert.equal((await s.request(command)).optionId, 'one')
  assert.match(s.requests[0].reason, /wc -c method.txt/)
  const r = permissionsFixture('read-only', 'rejected')
  assert.equal((await r.request(command)).outcome, 'cancelled')
  assert.match(r.notice, /run_command.*read-only/)
  assert.equal((await r.request(command)).outcome, 'cancelled')
  assert.equal(r.requests.length, 2)
})

test('stale permissions, other session ids and permanent-only requests cannot acquire access', async () => {
  const s = permissionsFixture('danger-full-access', 'allowed-once')
  assert.equal((await s.request(command, { sessionId: 'wrong' })).outcome, 'cancelled')
  assert.equal(
    (await s.request(command, { options: [{ kind: 'allow_always', optionId: 'forever' }] })).outcome,
    'cancelled',
  )
  s.mode = 'read-only'
  assert.equal((await s.request(command)).outcome, 'cancelled')
  assert.equal(s.requests.length, 0)
})

test('one Neon turn dispatches beyond eight jobs and coalesces duplicates', async (t) => {
  const calls = []
  const c = new Commander('/tmp', async (worker, task) => {
    calls.push([worker, task])
    return { ok: true, reply: task }
  }, 'multiple-jobs', { current: () => true })
  t.after(() => c.close())
  await c.startTeam()
  c.id = 'test'
  const ac = new AbortController()
  const prompt = Promise.withResolvers()
  c.write = (message) => prompt.resolve(message)
  const turn = c.ask('test', ac.signal, () => {})
  const message = await prompt.promise
  const { url, headers } = c.team.config
  for (let i = 0; i <= 12; i++) {
    const response = await fetch(url, {
      method: 'POST',
      headers: { Authorization: headers[0].value },
      body: JSON.stringify({
        jsonrpc: '2.0', method: 'tools/call', id: i,
        params: { name: i % 2 ? 'dispatch_codex' : 'dispatch_deepseek', arguments: { task: 'job ' + (i % 12) } },
      }),
    })
    const { result } = await response.json()
    assert.equal(result.isError, false)
    assert.equal(JSON.parse(result.content[0].text).reply, 'job ' + (i % 12))
  }
  assert.equal(calls.length, 12)
  c.receive(JSON.stringify({ id: message.id, result: { stopReason: 'end_turn' } }))
  await turn
})

test('long prompts survive 30 minutes and can still complete or be cancelled', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const c = new Commander('/tmp', () => {}, 'long-prompt', { current: () => true })
  c.id = 'test'
  let request
  c.write = (m) => { request = m }
  const ac = new AbortController()
  const turn = c.ask('first', ac.signal, () => {})
  assert.equal(request.method, 'session/prompt')
  t.mock.timers.tick(6 * 60 * 60 * 1000)
  assert.equal(c.pending.size, 1)
  c.receive(JSON.stringify({ id: request.id, result: { stopReason: 'end_turn' } }))
  await turn
  const next = c.ask('second', ac.signal, () => {})
  t.mock.timers.tick(6 * 60 * 60 * 1000)
  ac.abort()
  await assert.rejects(next, /已取消/)
  assert.equal(c.pending.size, 0)
})
