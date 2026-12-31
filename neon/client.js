// The web module is served verbatim by DSH. The Host imports the same
// descriptor table via CommonJS so neither side needs a build step.
;(function () {
  'use strict'
  const pkg = 'dsh-collab-mode'
  const key = 'collabModels'
  const provider = 'antigravity-acp'
  const codec = {
    mode: 'strict',
    typeSymbol: pkg + '#string',
    create: () => ({
      parse(value) {
        if (typeof value !== 'string' || value.length > 65536) throw TypeError('Invalid model data')
        return value
      },
    }),
  }
  const descriptors = ['list', 'refresh', 'choose'].map((method) => ({
    id: pkg + '#' + key + '/' + method,
    service: key,
    namespace: key,
    method,
    invocation: { kind: 'direct' },
    scope: { context: 'agent', wire: 'agentId' },
    parameters: [
      {
        name: 'agent',
        wire: 'agentId',
        source: 'lookup',
        lookup: 'agent',
        codec: { ...codec, typeSymbol: '@deepseek-ai/dsh-session/types#SessionId' },
      },
      ...(method === 'choose' ? [{ name: 'selection', wire: 'selection', source: 'json', codec }] : []),
    ],
    result: codec,
  }))
  const contribution = { package: pkg, descriptors }
  if (typeof window === 'undefined') {
    module.exports = contribution
    return
  }

  const remaining = (b) => {
    const amount = Math.round(100 * b.remaining)
    const label = { weekly: '周', '5h': '5 小时' }[b.window] ?? b.window
    return label + ' ' + (amount === 0 && b.remaining > 0 ? '<1' : amount) + '%'
  }
  const quota = (q) => q.map(remaining).join(' · ') || '额度未知'
  const recovery = (q) =>
    q
      .filter((b) => b.reset)
      .map((b) => remaining(b) + '，预计 ' + new Date(b.reset).toLocaleString() + ' 重置')
      .join('\n')

  window.__ModuleLoader__.load({
    id: pkg,
    factory(require) {
      const React = require('react')
      const h = React.createElement
      const failed = (message) => ({ ok: false, error: { code: 'collab/model', message } })

      // Both the picker and /model use this session directory. Leave the
      // shared Host catalog, defaults, other presets and child agents alone.
      function attach(ctx, sessionId) {
        if (ctx.sessions.subagentAddress(sessionId) !== undefined) return
        const binding = ctx.sessions.binding(sessionId)
        if (!binding) return
        const projection = binding.session.projections.faceOf('agentPreset')
        const directory = ctx.modelDirectories.directoryFor(sessionId)
        const { store, selectModel } = directory
        let group,
          enabled = false,
          disposed = false,
          generation = 0
        let lastRead = 0
        let status = {
          refresh: () => update('refresh'),
          // The member stream refreshes the Host cache after a quota warning.
          // Read it again when the picker opens, including on an existing tab.
          onOpen: () => {
            if (!status.loading && Date.now() - lastRead > 1500) void update()
          },
          loading: true,
        }

        function sync() {
          const state = store.getSnapshot()
          if (!enabled || (state.collabStatus === status && (!group || state.groups[0] === group))) return
          const groups = group ? [group, ...state.groups.filter((g) => g.id !== provider)] : state.groups
          const member = state.current?.provider === provider
          const routable = member ? !!group?.models.some((m) => m.id === state.current.model) : state.routable
          store.set({ ...state, groups, routable, collabStatus: status })
        }

        async function request(method, selection) {
          const result = await ctx.remote.collabModels[method](
            sessionId,
            ...(selection ? [JSON.stringify(selection)] : []),
          )
          if (!result.ok) throw Error(result.error.message)
          return JSON.parse(result.value)
        }
        async function update(method = 'list') {
          const seq = ++generation
          const preset = projection.getSnapshot()
          const known = preset === 'collab' || preset === 'collab-neon'
          if (!known && preset != null) {
            enabled = false
            group = undefined
            directory.syncInputs()
            return
          }
          enabled = known
          status = { ...status, loading: true }
          sync()
          try {
            const models = await request(method)
            if (seq !== generation || disposed) return
            lastRead = Date.now()
            enabled = models != null
            status = { ...status, loading: false }
            group = models?.length
              ? {
                  id: provider,
                  name: 'Antigravity 会员',
                  models: models.map((m) => ({
                    ...m,
                    name: m.name + (m.quota.some((b) => b.remaining <= 0) ? ' · 会员已用完' : ' · 会员'),
                    description:
                      '剩余 ' + quota(m.quota) + (recovery(m.quota) ? '\n' + recovery(m.quota) : ''),
                  })),
                }
              : undefined
            directory.syncInputs()
            return !!group
          } catch (error) {
            if (!disposed && seq === generation) {
              status = { ...status, loading: false }
              directory.syncInputs()
              console.warn('协作模式无法加载会员模型', error.message)
            }
          }
        }
        const choose = async (selection) => {
          if (!enabled) return selectModel(selection)
          try {
            const result = await request('choose', selection)
            return result.error ? failed(result.error) : { ok: true, value: result }
          } catch (error) {
            return failed(error.message)
          }
        }
        directory.selectModel = choose
        const stop = store.subscribe(sync)
        const stopPreset = projection.subscribe(() => update())
        void update()
        return () => {
          disposed = true
          stop()
          stopPreset()
          if (directory.selectModel === choose) directory.selectModel = selectModel
          if (enabled && !directory.disposed) directory.syncInputs()
        }
      }

      async function apply(ctx) {
        await ctx.remote.$mount(contribution)
        ctx.inject(['remote:collabModels'], (scope) => {
          function Attach({ id }) {
            React.useEffect(() => attach(scope, id), [id])
            return null
          }

          function Usage({ id }) {
            const store = scope.modelDirectories.directoryFor(id).store
            const state = React.useSyncExternalStore(
              (cb) => store.subscribe(cb),
              () => store.getSnapshot(),
            )
            const [loading, setLoading] = React.useState(false)
            const [refreshed, setRefreshed] = React.useState('')
            const onOpen = state.collabStatus?.onOpen
            React.useEffect(() => {
              onOpen?.()
            }, [onOpen])
            const models = state.groups.find((g) => g.id === provider)?.models
            if (!state.collabStatus) return null
            const busy = loading || state.collabStatus.loading
            const label = busy
              ? '正在查询会员模型…'
              : models?.length
                ? '会员剩余 · 点击刷新' + refreshed
                : '会员不可用 · 检查 agy 登录后重试'
            const details = new Map()
            for (const m of models ?? []) {
              const k = JSON.stringify(m.quota)
              if (!details.has(k)) details.set(k, m)
            }
            return h(
              'button',
              {
                type: 'button',
                role: 'menuitem',
                disabled: busy,
                style: {
                  display: 'grid',
                  gap: 4,
                  width: '100%',
                  padding: '8px 12px',
                  textAlign: 'left',
                  color: 'inherit',
                  background: 'transparent',
                  border: 0,
                  cursor: 'pointer',
                  fontSize: 13,
                },
                title: Array.from(details.values(), (m) => m.name + '\n' + recovery(m.quota)).join('\n'),
                onClick: async () => {
                  setLoading(true)
                  try {
                    setRefreshed('')
                    if (await state.collabStatus.refresh()) setRefreshed(' · 已更新')
                  } finally {
                    setLoading(false)
                  }
                },
              },
              h('strong', null, label),
              ...Array.from(details.values(), (m) =>
                h('span', { key: m.id }, m.name.split(' ')[0] + '　' + quota(m.quota)),
              ),
            )
          }
          for (const [name, component] of [
            ['conversation.input.overlay', Attach],
            ['conversation.input.model.options', Usage],
          ]) {
            scope.slots.inject(name, () =>
              scope.slots.register(
                {
                  name,
                  id: 'collab-models',
                  inject: (id) => ({ id }),
                },
                component,
              ),
            )
          }
        })
      }
      return { name: pkg, inject: ['sessions', 'modelDirectories', 'slots', 'remote'], apply }
    },
  })
})()
