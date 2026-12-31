import test from 'node:test'
import assert from 'node:assert/strict'
import { catalog, memberOutput, memberSelection, parseModels, route } from '../neon/catalog.mjs'
import { Commander } from '../neon/commander.mjs'
import { chooseModel, handoff, installAlias, bindPresets, memberMetadata } from '../neon/models.mjs'
import { apply } from '../neon/index.mjs'

const rows = [
  'Fetching available models...',
  'gemini-4-neon-high\tGemini Neon (High)',
  'gemini-4-neon-low\tGemini Neon (Low)',
  'gemini-4-neon-high\tGemini Neon (High)',
  'gemini-4-neon-xhigh\tGemini Neon (XHigh)',
  'gemini-pro-orchestrator-neon\tOrchestrator (Neon)',
  'claude-sonnet-5-5-medium\tClaude Sonnet 5.5 (Medium)',
].join('\n')
const subscription = { provider: route, model: 'gemini-4-neon' }
const local = { provider: 'test-api', model: 'local' }
const selected = (agent) => agent.mode === 'collab'
const fixture = () => {
  const changes = []
  const ctx = {
    llm: {
      isModelInCatalog: async (id, m) => id === local.provider && m === local.model,
      resolveCallConfig: async (s) => assert.deepEqual(s, local),
    },
    agentDefaultModel: {
      saveSelection() {
        assert.fail('changed global default')
      },
    },
  }
  const agent = { mode: 'collab', status: 'idle', model: { select: (s) => changes.push(s) } }
  const choose = (s, list = async () => parseModels(rows)) => chooseModel(ctx, agent, s, list, selected)
  return { agent, changes, choose }
}

test('account catalog groups effort suffixes, handles no-effort models and drops duplicate rows', () => {
  const models = parseModels(rows)
  assert.equal(models.length, 3)
  assert.deepEqual(
    models[0].reasoning.efforts.map((e) => e.id),
    ['low', 'high', 'xhigh'],
  )
  assert.equal(models[0].name, 'Gemini Neon')
  assert.equal(models[1].reasoning, undefined)
  assert.equal(models[1].id, 'gemini-pro-orchestrator-neon')
  assert.equal(models[2].reasoning.defaultEffort, 'medium')
  assert.throws(() => memberSelection(models, { ...subscription, reasoningEffort: 'medium' }), /思考档位/)
})

test('zero in either window blocks only that account group, permits manual API and other group, no auto retry', async () => {
  const { changes, choose } = fixture()
  let calls = 0
  const list = catalog(async (kind) => {
    calls++
    if (kind === 'models') return rows
    return JSON.stringify({
      command: {
        data: {
          groups: [
            {
              description: 'Models within this group: Gemini Neon, Orchestrator (Neon)',
              buckets: [
                { window: '5h', remaining_fraction: 0.75 },
                { window: 'weekly', remaining_fraction: 0, reset_time: '2099-05-18T14:00:00Z' },
              ],
            },
            {
              description: 'Models within this group: Claude Sonnet 5.5',
              buckets: [{ window: 'weekly', remaining_fraction: 0.1 }],
            },
          ],
        },
      },
    })
  })
  await Promise.all([list(), list(), list()])
  await assert.rejects(choose(subscription, list), /额度已用完.*2099/)
  await assert.rejects(choose({ provider: route, model: 'gemini-pro-orchestrator-neon' }, list), /额度已用完/)
  assert.deepEqual(changes, [])
  await choose({ provider: route, model: 'claude-sonnet-5-5' }, list)
  await choose(local, list)
  assert.deepEqual(changes, [
    { provider: route, model: 'claude-sonnet-5-5', reasoningEffort: 'medium' },
    local,
  ])
  assert.equal(calls, 2)
  await list(true)
  assert.equal(calls, 4)
})

test('cached quota expires at reset for both the picker and selection without assuming a refill', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 0, 1) })
  const group = {
    description: 'Models: Gemini Neon',
    buckets: [
      { window: '5h', remaining_fraction: 0, reset_time: new Date(Date.now() + 1000).toISOString() },
      { window: 'weekly', remaining_fraction: 0.4 },
    ],
  }
  const list = catalog(async (kind) =>
    kind === 'models' ? rows : JSON.stringify({ command: { data: { groups: [group] } } }),
  )
  const { choose } = fixture()
  await assert.rejects(choose(subscription, list), /已用完/)
  t.mock.timers.tick(1000)
  const [model] = await list()
  assert.deepEqual(
    model.quota.map((b) => b.window),
    ['weekly'],
  )
  await choose(subscription, list)
})

test('ordinary API remains available offline, during a membership failure, and after changing back', async () => {
  const { changes, choose } = fixture()
  const down = catalog(async () => {
    throw Error('offline')
  })
  await assert.rejects(choose(subscription, down), /不可用/)
  await choose(local, down)
  await choose({ ...subscription, reasoningEffort: 'low' })
  await choose(local, () => assert.fail('queried membership on API selection'))
  assert.deepEqual(changes, [local, { ...subscription, reasoningEffort: 'low' }, local])
  const models = await catalog(async (kind) => {
    if (kind === 'models') return rows
    throw Error('no usage endpoint')
  })()
  assert.deepEqual(memberSelection(models, subscription), { ...subscription, reasoningEffort: 'high' })
})

test('selection rejects invalid routes, unsupported efforts and a session that became busy', async () => {
  const { changes, choose, agent } = fixture()
  await assert.rejects(choose({ ...local, model: 'other' }), /配置/)
  await assert.rejects(choose({ ...subscription, model: 'missing' }), /不可用/)
  await assert.rejects(choose({ ...subscription, reasoningEffort: 'unsupported' }), /档位/)
  await assert.rejects(
    choose(subscription, async () => {
      agent.status = 'running'
      return parseModels(rows)
    }),
    /当前任务/,
  )
  agent.mode = 'standard'
  await assert.rejects(choose(local), /协作模式/)
  assert.deepEqual(changes, [])
})

test('legacy session id resolves without a second preset or changes to persisted history and is reversible', () => {
  const cleanup = []
  const registry = { requested: (id) => id, presetForSession: (s) => s.id }
  const original = registry.requested
  const old = Object.freeze({ id: 'collab-neon' })
  installAlias({ agentPresets: registry, effect: (fn) => cleanup.push(fn()) })
  assert.equal(registry.presetForSession(old), 'collab')
  assert.equal(registry.requested(old.id), 'collab')
  assert.equal(registry.requested('standard'), 'standard')
  cleanup.forEach((fn) => fn())
  assert.equal(registry.requested, original)
  assert.equal(registry.presetForSession(old), 'collab-neon')
})

test('ACP receives bounded visible history on API handoff, never tools, developer data or the current prompt twice', () => {
  const message = (role, kind) => ({
    role,
    source: { kind },
    content: [
      { type: 'text', text: kind },
      { type: 'thinking', text: 'private' },
    ],
  })
  const text = handoff(
    [
      message('system', 'system'),
      message('user', 'user'),
      message('user', 'runtime'),
      message('developer', 'developer'),
      message('tool', 'tool'),
      message('assistant', 'visible'),
      { ...message('user', 'user'), id: 'new', content: [{ type: 'text', text: 'new' }] },
    ],
    new Set(['new']),
  )
  assert.match(text, /visible/)
  assert.doesNotMatch(text, /private|runtime|system|developer|tool|new/)
  assert.ok(handoff(Array(50).fill(message('assistant', 'a'.repeat(10000))), new Set()).length < 6500)
})

test('metadata supports switch pressure checks without advertising a general model or inference endpoint', async () => {
  const adapter = memberMetadata(async () => parseModels(rows))
  assert.deepEqual(await adapter.listModels(), [])
  const { model, stream } = await adapter.prepareCall(route, subscription.model)
  assert.equal(model.reasoning.defaultEffort, 'high')
  assert.ok(model.context.contextWindow > 0)
  assert.throws(() => stream({}), /仅限/)
})

function hostHooks(agent, preset = 'collab') {
  const hooks = {}
  apply({
    agentPresets: { composedPreset: () => preset },
    agents: { get: () => agent },
    on: (key, fn) => {
      hooks[key] = fn
    },
  })
  return hooks
}

test('a member turn is bound to the exact model and signal, consumed once, and never granted to a child', async () => {
  const agent = { id: 'A', ctx: {}, session: { requestHeader: () => undefined } }
  const hooks = hostHooks(agent)
  const messages = [{ source: { kind: 'user' }, content: [{ type: 'text', text: 'hello' }] }]
  const signal = new AbortController().signal
  const request = { ...subscription, sessionId: agent.id, signal }
  const admit = () =>
    hooks['agent/pre-step']({ agent, modelSelection: subscription, messages, signal }, async () => ({
      kind: 'enter',
      messages,
    }))
  const stream = hooks['llm/stream']
  await admit()
  assert.throws(() => stream({ ...request, signal: undefined }))
  assert.throws(() => stream({ ...request, model: 'other' }))
  assert.throws(() => stream({ ...request, purpose: 'title' }))
  assert.equal(typeof stream(request).next, 'function')
  assert.throws(() => stream(request))
  agent.session.header = { origin: 'subagent' }
  await admit()
  assert.throws(() => stream(request))
})

test('a live ACP conversation changes model, then effort, and verifies actual values before prompting', async () => {
  const c = new Commander('/tmp', () => {}, 'config-test')
  const options = (model, effort) => [
    { id: 'model', currentValue: model, options: [{ value: 'next' }] },
    { id: 'thought_level', currentValue: effort, options: [{ value: 'low' }] },
    { id: 'mode', currentValue: 'default' },
  ]
  const calls = []
  c.call = async (method, { configId, value }) => {
    calls.push([configId, value])
    return { configOptions: options('next', configId === 'model' ? 'high' : 'low') }
  }
  const target = { model: 'next', reasoningEffort: 'low' }
  await c.configure(options('old', 'high'), target)
  assert.deepEqual(calls, [
    ['model', 'next'],
    ['thought_level', 'low'],
  ])
  c.call = async () => ({ configOptions: options('old', 'low') })
  await assert.rejects(c.configure(options('old', 'low'), target), /未生效/)
})

test('hot upgrade rebinds only idle live legacy roots, once, even with concurrent menu opens', async () => {
  const root = (id, mode, status = 'idle') => ({
    id,
    ctx: { mode },
    status,
    session: Object.freeze({ recorded: mode }),
  })
  const old = root('open', 'collab-neon')
  const running = root('busy', 'collab-neon', 'running')
  const child = {
    ...root('worker', 'collab-neon'),
    session: { header: { origin: 'subagent' }, recorded: 'collab-neon' },
  }
  const standard = root('plain', 'standard')
  const current = root('new', 'collab')
  const agents = [old, running, child, standard, current]
  const changes = []
  const done = Promise.withResolvers()
  let stop
  const registry = {
    composedPreset: (ctx) => ctx.mode,
    presetForSession: (session) => session.recorded,
    async recompose(ctx, mode) {
      changes.push(ctx)
      await done.promise
      ctx.mode = mode
    },
  }
  const ctx = {
    agentPresets: registry,
    agents: { list: () => agents, get: (id) => agents.find((a) => a.id === id) },
    loader: { await: async () => {} },
    on: (_, dispose) => {
      stop = dispose
    },
    effect: (f) => f(),
    logger: { warn: assert.fail },
  }
  const bindings = bindPresets(ctx)
  await new Promise((resolve) => setImmediate(resolve))
  assert.deepEqual(changes, [old.ctx])
  assert.ok(bindings.pending(old))
  const menu = bindings.prepare(old)
  bindings.idle(old)
  done.resolve()
  await menu
  assert.equal(bindings.pending(old), false)
  assert.equal(old.ctx.mode, 'collab')
  assert.equal(old.session.recorded, 'collab-neon')
  assert.deepEqual(changes, [old.ctx])
  running.status = 'idle'
  await bindings.prepare(running)
  assert.deepEqual(changes, [old.ctx, running.ctx])
  const stale = root('gone', 'collab-neon')
  await assert.rejects(bindings.prepare(stale), /未载入/)
  agents.push(stale)
  stop()
  bindings.idle(stale)
  await Promise.resolve()
  assert.equal(stale.ctx.mode, 'collab-neon')
})

test('a racing old API turn cannot issue a tool-less request while its preset is still retained', async () => {
  const agent = { ctx: {}, status: 'running', session: { header: {} } }
  const hooks = hostHooks(agent, 'collab-neon')
  await assert.rejects(hooks['agent/pre-step']({ agent, modelSelection: local }, assert.fail), /未调用 API/)
})

function replay(chunks) {
  const out = []
  const stream = memberOutput((s) => out.push(s))
  for (const chunk of chunks) stream.write(chunk)
  const error = stream.finish()
  return { error, text: out.join('') }
}

const notice =
  '⚠ Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 2h48m18s.\n'

test('terminal ACP quota notice is caught across every split point, preserving partial text', () => {
  for (const prefix of ['', '第一项已完成。\n\n']) {
    const input = prefix + notice
    for (let i = 0; i <= input.length; i++) {
      const { error, text } = replay([input.slice(0, i), input.slice(i)])
      assert.match(error, /2小时48分18秒.*未自动调用 API/)
      assert.equal(text, prefix)
    }
  }
})

test('an inline quota example stays ordinary text even when ACP splits before the notice', () => {
  for (const text of [
    '普通回复',
    'Individual',
    '例如：' + notice,
    '提示举例\n' + notice + '还有后文',
    '⚠️ quota is fine',
  ]) {
    const expected = { error: undefined, text }
    assert.deepEqual(replay(text), expected)
    for (let i = 0; i <= text.length; i++)
      assert.deepEqual(replay([text.slice(0, i), text.slice(i)]), expected)
  }
})

test('a genuine Google tool rejection remains an error and never duplicates a billed request', async () => {
  const agent = { ctx: {}, session: { header: {} } }
  const hooks = hostHooks(agent)
  let called = 0
  const failure = { code: 'PI_AI_ERROR', message: 'Provider stopped with: MALFORMED_FUNCTION_CALL' }
  const error = { type: 'finish', reason: { kind: 'error', failure } }
  const next = () => {
    called++
    return [error]
  }
  const options = { provider: 'google', model: 'gemini-4-neon', sessionId: 'A' }
  const result = await Array.fromAsync(hooks['llm/stream'](options, next))
  assert.equal(called, 1)
  assert.equal(result[0].reason.kind, 'error')
  assert.match(result[0].reason.failure.message, /工具调用格式无效.*MALFORMED_FUNCTION_CALL/)
  assert.equal(hooks['llm/stream']({ ...options, purpose: 'title' }, next)[0], error)
  assert.equal(hooks['llm/stream']({ ...options, provider: 'other' }, next)[0], error)
})
