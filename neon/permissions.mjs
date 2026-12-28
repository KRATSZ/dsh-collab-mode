// The user's per-session selection is authoritative. Never change global defaults.
export function accessFor(ctx, agent) {
  const mode = () => ctx.permissionPresets.current(agent.session)
  const initial = mode()
  const full =
    initial === 'danger-full-access' &&
    ctx.permissionPresets.resolve(initial).sandbox === 'danger-full-access' &&
    ctx.permissionPresets.resolve(initial).approval === 'never'
  return {
    initial,
    full,
    current: () => mode() === initial,
    async decide(tool, team, signal) {
      if (signal.aborted || mode() !== initial) return 'cancelled'
      const worker = team && (initial === 'workspace-write' || full)
      if (worker) return 'allowed-once'
      // Native file operations and shell commands follow the full-access preset.
      // An unrelated MCP server does not acquire standing permission.
      if (
        full &&
        tool.name !== 'call_mcp_tool' &&
        !tool.args?.ServerName &&
        ['execute', 'read', 'edit', 'delete', 'move', 'search', 'fetch'].includes(tool.kind)
      )
        return 'allowed-once'
      const label = String(tool.name || tool.kind || 'tool').slice(0, 100)
      const details = JSON.stringify(tool.args || tool.rawInput || {}).replace(
        /Bearer\s+[^"\s]+|(?:sk-|AQ\.|AIza)[\w-]{18,}/gi,
        '[redacted]',
      )
      return ctx.approval.request({
        agent,
        signal,
        toolName: 'Neon · ' + label,
        reason: [tool.title, details.slice(0, 1600), details.length > 1600 ? '（参数已截断）' : '']
          .filter(Boolean)
          .join('\n'),
      })
    },
  }
}
