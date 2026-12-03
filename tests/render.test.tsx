import { expect, test } from 'claude-code/testing'

const cat = (id: string, name: string, tokens: number, color: string, kind: string) => ({
  id,
  name,
  tokens,
  color,
  kind,
  isDeferred: kind === 'deferred',
})

const USAGE = {
  startedAt: 0,
  rateLimits: [
    { kind: 'five_hour', percentUsed: 48, resetsAt: '2026-12-02T15:20:00Z' },
    { kind: 'seven_day', percentUsed: 13, resetsAt: '2026-12-08T00:00:00Z' },
  ],
  context: {
    tokens: 150_000,
    window: 400_000,
    percent: 37,
    breakdown: {
      categories: [
        cat('system_prompt', 'System prompt', 4_400, 'promptBorder', 'used'),
        cat('system_tools', 'System tools', 12_500, 'inactive', 'used'),
        cat('mcp_tools', 'MCP tools', 8_700, 'ide', 'used'),
        cat('memory_files', 'Memory files', 10_500, 'remember', 'used'),
        cat('skills', 'Skills', 9_600, 'planMode', 'used'),
        cat('messages', 'Messages', 104_000, 'permission', 'used'),
        cat('autocompact_buffer', 'Autocompact buffer', 33_000, 'inactive', 'buffer'),
        cat('free_space', 'Free space', 217_300, 'inactive', 'free'),
      ],
      totalTokens: 149_700,
      maxTokens: 400_000,
      rawMaxTokens: 400_000,
      autocompactSource: 'settings',
      percentage: 37,
      gridRows: [],
      model: 'claude-opus-5-5',
      modelLabel: 'Opus 5.5',
      memoryFiles: [
        { path: '/p/CLAUDE.md', type: 'Project', tokens: 8_000 },
        { path: '/home/.claude/memory/MEMORY.md', type: 'AutoMem', tokens: 2_500 },
      ],
      mcpTools: [
        { name: 'mcp__a__x', serverName: 'atlassian', tokens: 5_000, isLoaded: true },
        { name: 'mcp__a__y', serverName: 'atlassian', tokens: 0, isLoaded: false },
        { name: 'mcp__c__z', serverName: 'chrome', tokens: 3_700, isLoaded: true },
      ],
      agents: [],
      skills: {
        totalSkills: 3,
        includedSkills: 3,
        tokens: 9_600,
        skillFrontmatter: [
          { name: 'release-notes', source: 'projectSettings', tokens: 400 },
          { name: 'frontend-design', source: 'plugin', pluginName: 'frontend-design', tokens: 300 },
          { name: 'pdf', source: 'built-in', tokens: 200 },
        ],
      },
      isAutoCompactEnabled: true,
      apiUsage: null,
    },
  },
}

const PANE = {
  plugin: 'context-map',
  component: 'Pane',
  requestId: 'context-map',
  props: {
    title: 'Context',
    isFocused: true,
    bodyColumns: 70,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 40 },
    view: {},
  },
} as const

const HINT = {
  plugin: 'context-map',
  component: 'PromptHint',
  props: { isDraft: false, isWorking: false, hint: '⏵⏵ auto mode on' },
} as const

test('the strip and every pane tab draw from a measured context', async ($, on) => {
  on('command.register', () => ({ value: { command: 'context-map' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.close', () => ({ value: undefined }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.usage', () => ({ value: USAGE }))
  on('session.cwd', () => ({ value: '/p' }))
  on('env.get', () => ({ value: '/home' }))
  on('clock.now', () => ({ value: Date.parse('2026-12-02T12:00:00Z') }))
  on('fs.read', () => ({ deny: 'missing' }))
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)
    return <Text>⏵⏵ auto mode on</Text>
  })

  await $.session.start({ cwd: '/p', surface: 'terminal', isInteractive: true })
  // /context-map measures before it opens the pane.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const opened = await $.command.run({ command: 'context-map', args: '' } as any)
  expect(opened.text).toContain('opened')

  const strip = await $.ui.mount({ ...HINT, surface: 'terminal' })
  expect(await strip.find({ type: 'Text', text: /auto mode on/ })).toBeDefined()
  expect(await strip.find({ type: 'Text', text: /Opus 5\.5/ })).toBeDefined()
  expect(await strip.find({ type: 'Text', text: /150k\/400k/ })).toBeDefined()
  expect(await strip.find({ type: 'Text', text: /Session/ })).toBeDefined()
  await strip.unmount()

  const pane = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await pane.find({ type: 'Text', text: /37% used/ })).toBeDefined()
  expect(await pane.find({ type: 'Text', text: /Plan usage/ })).toBeDefined()

  await pane.press({ key: 'memory' })
  expect(await pane.find({ type: 'Text', text: /CLAUDE\.md/ })).toBeDefined()

  await pane.press({ key: 'skills' })
  expect(await pane.find({ type: 'Text', text: /release-notes/ })).toBeDefined()

  await pane.press({ key: 'mcp' })
  expect(await pane.find({ type: 'Text', text: /atlassian/ })).toBeDefined()
  await pane.unmount()
})
