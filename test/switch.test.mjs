import test from 'node:test'
import assert from 'node:assert/strict'
import { catalog, memberSelection, parseModels, route } from '../neon/catalog.mjs'
import { Commander } from '../neon/commander.mjs'
import { chooseModel, handoff, installAlias, memberMetadata } from '../neon/models.mjs'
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

test('a member turn is bound to the exact model and signal, consumed once, and never granted to a child', async () => {
  const hooks = {}
  apply({
    agentPresets: { composedPreset: () => 'collab' },
    on: (key, fn) => {
      hooks[key] = fn
    },
  })
  const agent = { id: 'A', ctx: {}, session: { requestHeader: () => undefined } }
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
