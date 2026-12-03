export type Row = { id?: string; name: string; tokens: number; color?: string; detail?: string; isOn?: boolean }

export type Limit = { label: string; percent: number; resets?: string }

export type Snapshot = {
  at: number
  model: string
  used: number
  max: number
  percent: number
  categories: Row[]
  memory: Row[]
  skills: Row[]
  skillsListed: number
  skillsTotal: number
  mcp: Row[]
  agents: Row[]
  limits: Limit[]
}

export type Effort = string | null

export type Tab = 'overview' | 'memory' | 'skills' | 'mcp'

declare module 'claude-code' {
  interface PluginState {
    'context-map': { snapshot: Shaped<Snapshot | null>; tab: Shaped<Tab>; effort: Shaped<Effort>; model: Shaped<string | null>; open: Shaped<boolean> }
  }
}
