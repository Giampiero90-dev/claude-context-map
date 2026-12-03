import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Effort, Limit, Row, Snapshot, Tab } from '../types'

const PANE = 'context-map'
const TITLE = 'Context'
const snapshot = atom({ plugin: 'context-map', key: 'snapshot' } as const, null, { shape: 'snapshot-3' })
const effort = atom({ plugin: 'context-map', key: 'effort' } as const, null as Effort, { shape: 'effort-1' })
const model = atom({ plugin: 'context-map', key: 'model' } as const, null as string | null, { shape: 'model-1' })
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max']
const effortColor = (level: string): string =>
  ({ low: 'inactive', medium: 'suggestion', high: 'success', xhigh: 'warning', max: 'claude' } as Record<string, string>)[level] ?? 'text'

const paneOpen = atom({ plugin: 'context-map', key: 'open' } as const, false, { shape: 'open-1' })
const tab = atom({ plugin: 'context-map', key: 'tab' } as const, 'overview', { shape: 'tab-1' })

const TABS: { id: Tab; label: string; hotkey: string }[] = [
  { id: 'overview', label: 'Overview', hotkey: '1' },
  { id: 'memory', label: 'Memory', hotkey: '2' },
  { id: 'skills', label: 'Skills', hotkey: '3' },
  { id: 'mcp', label: 'MCP', hotkey: '4' },
]

const trim = (s: string): string => s.replace(/\.0$/, '')
const fmt = (n: number): string =>
  n >= 1_000_000
    ? `${trim((n / 1_000_000).toFixed(1))}M`
    : n >= 100_000
      ? `${Math.round(n / 1000)}k`
      : n >= 1000
        ? `${trim((n / 1000).toFixed(1))}k`
        : String(Math.round(n))

const bar = (value: number, max: number, width: number): string => {
  const cells = Math.max(1, width)
  const filled = max > 0 ? Math.min(cells, Math.round((value / max) * cells)) : 0
  return '█'.repeat(filled) + '░'.repeat(cells - filled)
}

const shortPath = (path: string, home: string | undefined, cwd: string): string => {
  if (path.startsWith(cwd + '/')) return path.slice(cwd.length + 1)
  if (home && path.startsWith(home + '/')) return '~' + path.slice(home.length)
  return path
}

async function configuredServers($: EngineInterface, home: string | undefined, cwd: string): Promise<string[]> {
  const names = new Set<string>()
  const readJson = async (path: string): Promise<any> => {
    try {
      return JSON.parse((await $.fs.read(path)) as string)
    } catch {
      return undefined
    }
  }
  if (home) {
    const user = await readJson(`${home}/.claude.json`)
    Object.keys(user?.mcpServers ?? {}).forEach(n => names.add(n))
    Object.keys(user?.projects?.[cwd]?.mcpServers ?? {}).forEach(n => names.add(n))
  }
  const project = await readJson(`${cwd}/.mcp.json`)
  Object.keys(project?.mcpServers ?? {}).forEach(n => names.add(n))
  return [...names]
}

const LIMIT_LABELS: Record<string, string> = { five_hour: 'Session', seven_day: 'Week', spend_limit: 'Spend' }

const resetLabel = (iso: string | undefined, now: number): string | undefined => {
  if (!iso) return undefined
  const at = new Date(iso)
  if (Number.isNaN(at.getTime())) return undefined
  const time = at.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
  const isToday = at.getTime() - now < 24 * 3600_000 && at.getDate() === new Date(now).getDate()
  return isToday ? time : `${at.toLocaleDateString(undefined, { weekday: 'short' })} ${time}`
}

const limitColor = (pct: number): string => (pct >= 90 ? 'error' : pct >= 70 ? 'warning' : 'suggestion')

async function refresh($: EngineInterface): Promise<void> {
  const usage = await $.session.usage({ breakdown: 'summary' })
  const b = usage.context.breakdown
  if (!b) return
  const home = await $.env.get('HOME')
  const cwd = await $.session.cwd()

  const servers = new Map<string, { tools: number; loaded: number; tokens: number }>()
  for (const t of b.mcpTools) {
    const s = servers.get(t.serverName) ?? { tools: 0, loaded: 0, tokens: 0 }
    s.tools++
    if (t.isLoaded) {
      s.loaded++
      s.tokens += t.tokens
    }
    servers.set(t.serverName, s)
  }
  const mcp: Row[] = [...servers.entries()]
    .map(([name, s]) => ({
      name,
      tokens: s.tokens,
      isOn: true,
      detail: `${s.tools} tools${s.loaded < s.tools ? `, ${s.loaded} loaded` : ''}`,
    }))
    .sort((a, b) => b.tokens - a.tokens || a.name.localeCompare(b.name))
  for (const name of await configuredServers($, home, cwd)) {
    if (!servers.has(name)) mcp.push({ name, tokens: 0, isOn: false, detail: 'configured, not connected' })
  }

  const now = await $.clock.now()
  const limits: Limit[] = usage.rateLimits.map(l => ({
    label: LIMIT_LABELS[l.kind] ?? l.kind,
    percent: l.percentUsed,
    resets: resetLabel(l.resetsAt, now),
  }))

  const next: Snapshot = {
    at: now,
    limits,
    model: b.modelLabel ?? b.model,
    used: b.totalTokens,
    max: b.rawMaxTokens,
    percent: b.percentage,
    categories: b.categories
      .filter(c => c.kind !== 'deferred' && c.tokens > 0)
      .map(c => ({ id: c.id, name: c.name, tokens: c.tokens, color: c.color, detail: c.kind })),
    memory: b.memoryFiles.map(f => ({ name: shortPath(f.path, home, cwd), tokens: f.tokens, detail: f.type })),
    skills: (b.skills?.skillFrontmatter ?? [])
      .map(s => ({ name: s.name, tokens: s.tokens, detail: s.pluginName ?? s.source }))
      .sort((a, b) => b.tokens - a.tokens),
    skillsListed: b.skills?.includedSkills ?? 0,
    skillsTotal: b.skills?.totalSkills ?? 0,
    mcp,
    agents: b.agents.map(a => ({ name: a.agentType, tokens: a.tokens, detail: a.source })),
  }
  await update($, snapshot, () => next)
}

const safeRefresh = async ($: EngineInterface): Promise<void> => {
  try {
    await refresh($)
  } catch {
    // A breakdown can fail mid-compaction or before a session binds; the next turn retries.
  }
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({ name: 'context-map', description: 'Open or close the context map pane' })
    const result = await next(e)
    void safeRefresh($)
    // A reload runs session.start again: close a pane left open by the previous load.
    await update($, paneOpen, () => false)
    void $.ui.close({ id: PANE }).catch(() => undefined)
    return result
  })

  // /context-map toggles the pane; Esc, the q button or the pane's own close mark also close it.
  on('command.run', { command: 'context-map' }, async $ => {
    if (await read($, paneOpen)) {
      await update($, paneOpen, () => false)
      await $.ui.close({ id: PANE })
      return { text: 'Context map closed.' }
    }
    await safeRefresh($)
    await update($, paneOpen, () => true)
    await $.ui.open({ id: PANE, title: TITLE, focus: true, closeOnEscape: true })
    return { text: 'Context map opened. Esc or q closes it.' }
  })

  on('ui.close', async ($, e, next) => {
    if (e.id === PANE) await update($, paneOpen, () => false)
    return next(e)
  })

  // Each main-conversation request carries the model and effort actually sent.
  on('turn.step', async function* ($, e, next) {
    if (!e.agentId) {
      const level = e.effort === undefined ? null : String(e.effort)
      if (level !== (await read($, effort))) await update($, effort, () => level)
      if (e.model !== (await read($, model))) await update($, model, () => e.model)
    }
    return yield* next(e)
  })

  on('turn.complete', async ($, e, next) => {
    const result = await next(e)
    void safeRefresh($)
    return result
  })

  on('session.compact', async ($, e, next) => {
    const result = await next(e)
    void safeRefresh($)
    return result
  })

  // A compact strip under the prompt's hint line (the "⏵⏵ auto mode on" row).
  on('ui.render', { component: 'PromptHint' }, async ($, e, next) => {
    const engineLine = await next(e)
    const snap = await read($, snapshot)
    if (!snap) return engineLine
    const level = await read($, effort)
    const modelId = await read($, model)
    const { Box, Text } = $.ui.resolve(e)
    const cols = Math.max(40, e.viewport?.columns ?? 100)
    const barWidth = Math.min(24, Math.floor(cols / 7))

    return (
      <Box flexDirection="column">
        {engineLine}
        <Box flexDirection="column" marginY={1} paddingLeft={2}>
          <Text wrap="truncate">
            <Text dimColor>{'Model   '}</Text>
            <Text bold>{snap.model || modelId || '—'}</Text>
            {level && <Text dimColor>{'   Effort '}</Text>}
            {level && effortDots(Text, level)}
          </Text>
          <Box marginTop={1}>
            <Text wrap="truncate">
              <Text dimColor>{'Context '}</Text>
              {stackedBar(Text, snap, barWidth)}
              <Text color={usageColor(snap.percent)} bold>
                {' '}
                {snap.percent}%
              </Text>
              <Text dimColor>
                {' '}
                {fmt(snap.used)}/{fmt(snap.max)}
              </Text>
            </Text>
          </Box>
          {snap.limits.length > 0 && (
            <Box marginTop={1}>
              <Text wrap="truncate">
                {snap.limits.map((l, i) => (
                  <Text key={l.label}>
                    {i > 0 && <Text dimColor>{'    '}</Text>}
                    <Text dimColor>{l.label.padEnd(8)}</Text>
                    {blockBar(Text, l.percent, 100, barWidth, limitColor(l.percent))}
                    <Text color={limitColor(l.percent)} bold>
                      {' '}
                      {Math.round(l.percent)}%
                    </Text>
                    {l.resets && <Text dimColor> · resets {l.resets}</Text>}
                  </Text>
                ))}
              </Text>
            </Box>
          )}
        </Box>
      </Box>
    )
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button } = $.ui.resolve(e)
    const snap = await read($, snapshot)
    const current = await read($, tab)
    const level = await read($, effort)
    const cols = Math.max(30, e.props.bodyColumns ?? 60)
    const rows = Math.max(8, (e.viewport?.rows ?? 30) - 10)
    const inner = cols - 4 // inside a rounded card: border + paddingX 1

    const select = (id: Tab) => () => void update($, tab, () => id)

    const tabs = (
      <Box flexDirection="row" justifyContent="space-between">
        <Box flexDirection="row" gap={1}>
          {TABS.map(t => (
            <Button key={t.id} hotkey={t.hotkey} onPress={select(t.id)} label={t.label}>
              {t.id === current ? (
                <Text inverse bold color="claude">
                  {` ${t.hotkey} ${t.label} `}
                </Text>
              ) : (
                <Text dimColor>{` ${t.hotkey} ${t.label} `}</Text>
              )}
            </Button>
          ))}
        </Box>
        <Box flexDirection="row" gap={1}>
          <Button key="refresh" hotkey="r" plain dimColor onPress={() => void safeRefresh($)}>
            refresh
          </Button>
          <Button key="close" hotkey="q" plain dimColor onPress={() => void $.ui.close({ id: PANE })}>
            close
          </Button>
        </Box>
      </Box>
    )

    if (!snap) {
      return (
        <Box flexDirection="column" gap={1}>
          {tabs}
          <Text dimColor>Measuring context… it fills in after the next turn.</Text>
        </Box>
      )
    }

    const nameWidth = Math.max(10, Math.min(30, Math.floor(cols * 0.38)))
    const lineWidth = Math.max(6, cols - nameWidth - 7 - 6 - 2)

    const rule = (title: string, right?: string) => {
      const fill = Math.max(2, cols - title.length - (right ? right.length + 2 : 0) - 2)
      return (
        <Text>
          <Text bold>{title} </Text>
          <Text dimColor>{'─'.repeat(fill)}</Text>
          {right && <Text dimColor> {right}</Text>}
        </Text>
      )
    }

    const row = (r: Row, total: number, color: string, i: number, tag?: string) => {
      const share = total > 0 ? Math.round((r.tokens / total) * 100) : 0
      const nameColor = r.isOn === false ? 'error' : undefined
      return (
        <Box key={`${r.name}-${i}`} flexDirection="row">
          <Box width={nameWidth}>
            <Text wrap="truncate-middle" color={nameColor}>
              {r.isOn === undefined ? '' : r.isOn ? <Text color="success">● </Text> : <Text color="error">○ </Text>}
              {r.name}
              {tag && <Text dimColor> {tag}</Text>}
            </Text>
          </Box>
          <Box width={lineWidth} marginLeft={1}>
            {lineBar(Text, r.tokens, total, lineWidth, color)}
          </Box>
          <Box width={7} justifyContent="flex-end">
            <Text tabular>{r.tokens > 0 ? fmt(r.tokens) : '—'}</Text>
          </Box>
          <Box width={6} justifyContent="flex-end">
            <Text dimColor tabular>
              {r.tokens > 0 ? `${share}%` : ''}
            </Text>
          </Box>
        </Box>
      )
    }

    const list = (items: Row[], color: string, empty: string, tagOf?: (r: Row) => string | undefined) => {
      const total = Math.max(1, ...items.map(r => r.tokens))
      const room = Math.max(3, rows - 6)
      return (
        <Box flexDirection="column">
          {items.length === 0 && <Text dimColor>{empty}</Text>}
          {items.slice(0, room).map((r, i) => row(r, total, color, i, tagOf?.(r)))}
          {items.length > room && <Text dimColor>  …and {items.length - room} more</Text>}
        </Box>
      )
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const card = (children: any) => (
      <Box flexDirection="column" borderStyle="round" borderDimColor paddingX={1}>
        {children}
      </Box>
    )

    const free = snap.categories.find(c => c.detail === 'free')?.tokens ?? Math.max(0, snap.max - snap.used)
    const legendItems = snap.categories.filter(c => c.detail === 'used')

    const summary = card(
      <Box flexDirection="column">
        <Box flexDirection="row" justifyContent="space-between">
          <Text bold>{snap.model}</Text>
          {level && (
            <Text>
              <Text dimColor>effort </Text>
              {effortDots(Text, level)}
            </Text>
          )}
        </Box>
        <Box marginTop={1}>
          {stackedBar(Text, snap, inner)}
        </Box>
        <Text>
          <Text color={usageColor(snap.percent)} bold>
            {snap.percent}% used
          </Text>
          <Text dimColor>
            {'  ·  '}
            {fmt(snap.used)} of {fmt(snap.max)}
            {'  ·  '}
            {fmt(free)} free
          </Text>
        </Text>
        <Box marginTop={1} flexDirection="row" flexWrap="wrap" columnGap={2}>
          {legendItems.map(c => (
            <Text key={c.name}>
              <Text color={c.color}>■</Text> {c.name} <Text dimColor>{fmt(c.tokens)}</Text>
            </Text>
          ))}
          <Text>
            <Text dimColor>▒</Text> buffer
          </Text>
          <Text>
            <Text dimColor>░</Text> free
          </Text>
        </Box>
      </Box>,
    )

    const plan =
      snap.limits.length > 0 &&
      card(
        <Box flexDirection="column">
          <Text bold>Plan usage</Text>
          {snap.limits.map(l => (
            <Box key={l.label} flexDirection="row" marginTop={1}>
              <Box width={9}>
                <Text>{l.label}</Text>
              </Box>
              {blockBar(Text, l.percent, 100, Math.max(6, inner - 9 - 6 - 22), limitColor(l.percent))}
              <Box width={6} justifyContent="flex-end">
                <Text color={limitColor(l.percent)} bold>
                  {Math.round(l.percent)}%
                </Text>
              </Box>
              <Box width={22} justifyContent="flex-end">
                <Text dimColor wrap="truncate">
                  {l.resets ? `resets ${l.resets}` : ''}
                </Text>
              </Box>
            </Box>
          ))}
        </Box>,
      )

    let body
    if (current === 'overview') {
      const live = snap.mcp.filter(m => m.isOn).length
      const sources: Row[] = [
        { name: `Memory files · ${snap.memory.length}`, tokens: sum(snap.memory) },
        { name: `Skills · ${snap.skillsListed}/${snap.skillsTotal}`, tokens: sum(snap.skills) },
        { name: `MCP servers · ${live}/${snap.mcp.length}`, tokens: sum(snap.mcp) },
        { name: `Agents · ${snap.agents.length}`, tokens: sum(snap.agents) },
      ]
      // Same colours as the legend above, so a source and its segment match.
      const colorOf = (id: string, fallback: string): string =>
        snap.categories.find(c => c.id === id)?.color ?? fallback
      const colors = [
        colorOf('memory_files', 'remember'),
        colorOf('skills', 'planMode'),
        colorOf('mcp_tools', 'ide'),
        colorOf('custom_agents', 'claude'),
      ]
      body = (
        <Box flexDirection="column" gap={1}>
          {summary}
          {plan}
          <Box flexDirection="column">
            {rule('Sources', 'share of used context')}
            {sources.map((r, i) => row(r, snap.used, colors[i] ?? 'suggestion', i))}
          </Box>
        </Box>
      )
    } else if (current === 'memory') {
      body = (
        <Box flexDirection="column" gap={1}>
          <Box flexDirection="column">
            {rule('CLAUDE.md & memory', `${snap.memory.length} files · ${fmt(sum(snap.memory))}`)}
            {list(snap.memory, 'remember', 'No memory files loaded.', r => r.detail)}
          </Box>
          {snap.agents.length > 0 && (
            <Box flexDirection="column">
              {rule('Custom agents', fmt(sum(snap.agents)))}
              {list(snap.agents, 'claude', '', r => r.detail)}
            </Box>
          )}
        </Box>
      )
    } else if (current === 'skills') {
      body = (
        <Box flexDirection="column">
          {rule('Skills', `${snap.skillsListed} of ${snap.skillsTotal} listed · ${fmt(sum(snap.skills))}`)}
          {list(snap.skills, 'planMode', 'No skills listed.', r => r.detail)}
        </Box>
      )
    } else {
      const live = snap.mcp.filter(m => m.isOn).length
      const down = snap.mcp.length - live
      body = (
        <Box flexDirection="column">
          {rule('MCP servers', `${live} connected${down > 0 ? ` · ${down} down` : ''} · ${fmt(sum(snap.mcp))}`)}
          {list(snap.mcp, 'ide', 'No MCP servers.', r => r.detail)}
        </Box>
      )
    }

    return (
      <Box flexDirection="column" gap={1}>
        {tabs}
        {body}
      </Box>
    )
  })
}

// ── Drawing helpers ─────────────────────────────────────────────────────────

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type TextEl = any

const sum = (rs: Row[]): number => rs.reduce((n, r) => n + r.tokens, 0)

const usageColor = (pct: number): string => (pct >= 85 ? 'error' : pct >= 60 ? 'warning' : 'success')

/** Effort as five dots, filled up to the level. */
function effortDots(Text: TextEl, level: string) {
  const at = EFFORTS.indexOf(level)
  const color = effortColor(level)
  return (
    <Text>
      {at >= 0 && <Text color={color}>{'●'.repeat(at + 1)}</Text>}
      {at >= 0 && <Text dimColor>{'○'.repeat(EFFORTS.length - at - 1)}</Text>}
      <Text color={color} bold>
        {at >= 0 ? ' ' : ''}
        {level}
      </Text>
    </Text>
  )
}

/** A thick bar: solid fill on a shaded track. */
function blockBar(Text: TextEl, value: number, max: number, width: number, color: string) {
  const cells = Math.max(1, width)
  const filled = max > 0 && value > 0 ? Math.max(1, Math.min(cells, Math.round((value / max) * cells))) : 0
  return (
    <Text>
      <Text color={color}>{'█'.repeat(filled)}</Text>
      <Text dimColor>{'░'.repeat(cells - filled)}</Text>
    </Text>
  )
}

/** A thin bar: a coloured fill on a dim track. */
function lineBar(Text: TextEl, value: number, max: number, width: number, color: string) {
  const cells = Math.max(1, width)
  const filled = max > 0 && value > 0 ? Math.max(1, Math.min(cells, Math.round((value / max) * cells))) : 0
  return (
    <Text>
      <Text color={color}>{'━'.repeat(filled)}</Text>
      <Text dimColor>{'─'.repeat(cells - filled)}</Text>
    </Text>
  )
}

/** The context window as one bar, a coloured segment per category, like /context's grid. */
function stackedBar(Text: TextEl, snap: Snapshot, width: number) {
  const cells = Math.max(4, width)
  const parts = snap.categories.map(c => ({ ...c, exact: snap.max > 0 ? (c.tokens / snap.max) * cells : 0 }))
  // Largest-remainder rounding so the segments always fill the bar exactly.
  const counts = parts.map(p => Math.floor(p.exact))
  let left = cells - counts.reduce((a, b) => a + b, 0)
  const order = parts.map((p, i) => ({ i, r: p.exact - Math.floor(p.exact) })).sort((a, b) => b.r - a.r)
  for (const { i } of order) {
    if (left <= 0) break
    counts[i] = (counts[i] ?? 0) + 1
    left--
  }
  return (
    <Text>
      {parts.map((p, i) => {
        const n = counts[i] ?? 0
        if (n <= 0) return null
        if (p.detail === 'free') return <Text key={p.name} dimColor>{'░'.repeat(n)}</Text>
        if (p.detail === 'buffer') return <Text key={p.name} dimColor>{'▒'.repeat(n)}</Text>
        return (
          <Text key={p.name} color={p.color}>
            {'█'.repeat(n)}
          </Text>
        )
      })}
    </Text>
  )
}
