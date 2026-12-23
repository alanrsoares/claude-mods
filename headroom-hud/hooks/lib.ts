import type { AgentInfo, ContextCategory, PluginOptions, SessionMessage, SessionPromptCache, SessionRateLimit } from 'claude-code'

import type { CategoryStat, ContextLimits, Headroom, Spend, Totals } from '../types'

export type HudConfig = {
  autoDock: boolean
  showCost: boolean
  showCategories: boolean
  showTurnsLeft: boolean
  showElapsed: boolean
  showCache: boolean
  showAgents: boolean
  showRateLimits: boolean
  showProxy: boolean
}

export const DEFAULT_CONFIG: HudConfig = {
  autoDock: true,
  showCost: true,
  showCategories: true,
  showTurnsLeft: true,
  showElapsed: true,
  showCache: true,
  showAgents: true,
  showRateLimits: true,
  showProxy: true,
}

export const CONFIG_KEYS = Object.keys(DEFAULT_CONFIG) as (keyof HudConfig)[]

/** Reads boolean HUD options with defaults for omitted or non-boolean entries. */
export const parseConfig = (options?: PluginOptions): HudConfig => {
  const out = { ...DEFAULT_CONFIG }
  if (!options) return out
  for (const k of CONFIG_KEYS) {
    if (typeof options[k] === 'boolean') out[k] = options[k]
  }
  return out
}

export const tokens = (n: number) => {
  const k = Math.round(n / 1e3)
  return n >= 1e6 || k >= 1e3 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${k}k` : `${n}`
}

export const usd = (n: number) => `$${n.toFixed(n >= 100 ? 0 : 2)}`

/** `45s`, `25m`, `2h05`. */
export const duration = (ms: number) => {
  const s = Math.floor(ms / 1e3)
  const m = Math.floor(s / 60)
  return s < 60 ? `${s}s` : m < 60 ? `${m}m` : `${Math.floor(m / 60)}h${String(m % 60).padStart(2, '0')}`
}

export const NO_SPEND: Spend = { prev: 0, turns: [] }
const TURNS = 16

/** The session total at a turn's end as one more turn; a total below the last one means `/clear`, so start over. */
export const record = (s: Spend, total: number, contextTokens?: number): Spend => {
  if (total < s.prev)
    return contextTokens === undefined
      ? { prev: total, turns: [] }
      : { prev: total, turns: [], prevTokens: contextTokens, growth: [] }
  const turns = [...s.turns, total - s.prev].slice(-TURNS)
  if (contextTokens === undefined) return { ...s, prev: total, turns }
  // a drop in context tokens means compaction; reset the growth window
  if (s.prevTokens !== undefined && contextTokens < s.prevTokens)
    return { prev: total, turns, prevTokens: contextTokens, growth: [] }
  const growth =
    s.prevTokens === undefined ? (s.growth ?? []) : [...(s.growth ?? []), contextTokens - s.prevTokens].slice(-TURNS)
  return { prev: total, turns, prevTokens: contextTokens, growth }
}

/** Positive finite number parsed from a settings/env value, or undefined. */
export const positiveNumber = (value: unknown): number | undefined => {
  const n = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN
  return Number.isFinite(n) && n > 0 ? n : undefined
}

/** Resolves effective context window, percentage, and nudge threshold against settings/env/breakdown limits. */
export const effectiveContext = (
  context: { percent?: number; tokens?: number; window: number },
  limits: ContextLimits | undefined,
  defaultNudgePct: number,
) => {
  const cap = positiveNumber(limits?.window)
  const window = cap !== undefined && cap < context.window ? cap : context.window
  const percent =
    context.tokens !== undefined && window > 0 && (window !== context.window || context.percent === undefined)
      ? Math.min(100, Math.round((context.tokens / window) * 100))
      : context.percent
  const threshold = positiveNumber(limits?.threshold)
  const nudgeAt =
    threshold !== undefined && window > 0
      ? Math.min(defaultNudgePct, Math.max(1, Math.round((threshold / window) * 100) - 5))
      : defaultNudgePct
  return { context: { ...context, window, percent }, nudgeAt, threshold }
}

/** Estimated turns remaining before `limit` tokens, from recent positive per-turn token growth. */
export const turnsLeft = (tokensNow: number | undefined, limit: number, growth?: readonly number[]) => {
  if (tokensNow === undefined || !growth || tokensNow >= limit) return undefined
  const pos = growth.filter(g => g > 0)
  if (pos.length < 2) return undefined
  const avg = pos.reduce((a, b) => a + b, 0) / pos.length
  return avg > 0 ? Math.max(1, Math.floor((limit - tokensNow) / avg)) : undefined
}

const CAT_NAMES: Record<string, string> = {
  Messages: 'msg',
  'System prompt': 'sys',
  'System tools': 'tools',
  'MCP tools': 'mcp',
  'Memory files': 'mem',
  'Custom agents': 'agents',
  Skills: 'skills',
  'Slash commands': 'cmds',
}

/** Top `limit` used context categories, shortened for compact dock display. */
export const topCategories = (categories: readonly ContextCategory[], limit = 3): CategoryStat[] =>
  categories
    .filter(c => c.kind === 'used' && !c.isDeferred && c.tokens > 0)
    .sort((a, b) => b.tokens - a.tokens)
    .slice(0, limit)
    .map(c => ({ name: CAT_NAMES[c.name] ?? c.name.toLowerCase(), tokens: c.tokens }))

const RATE_NAMES: Record<string, string> = {
  five_hour: '5h',
  seven_day: '7d',
  spend_limit: 'cap',
}

/** Formats one rate-limit window as colored segments, with optional reset countdown. */
export const rateLimitSegs = (r: SessionRateLimit, now: number): Seg[] => {
  const label = RATE_NAMES[r.kind] ?? r.kind
  const pct = Math.round(r.percentUsed)
  const resetMs = r.resetsAt ? Date.parse(r.resetsAt) - now : NaN
  const reset = Number.isFinite(resetMs) && resetMs > 0 ? ` · ${duration(resetMs)}` : ''
  return [
    { text: `  ${label} `, dim: true },
    { text: `${pct}%`, color: heat(pct) },
    ...(reset ? [{ text: reset, dim: true as const }] : []),
  ]
}

/** Remaining prompt-cache warmth in ms: 0 once cold; undefined before the first response reports a cache. */
export const cacheRemaining = (cache: SessionPromptCache | undefined, now: number) =>
  cache === undefined ? undefined : cache.isWarm && cache.expiresAt !== undefined ? Math.max(0, cache.expiresAt - now) : 0

const CACHE_WARN_MS = 60_000

/** Why the latest cache miss happened, as short words; an expiry is left out, since `cold` says it. */
export const missCause = (cache: SessionPromptCache | undefined) =>
  cache?.lastMissCauses
    ?.filter(c => !c.startsWith('ttl_expired') && c !== 'unknown')
    .map(c => c.replace(/_changed$/, '').replaceAll('_', ' '))
    .join(', ') || undefined

export type AgentRow = { task: string; tokens: number; usd?: number }

/** The agents at work, oldest first. */
export const agentRows = (agents: readonly AgentInfo[]): AgentRow[] =>
  agents
    .filter(a => a.status === 'running' || a.status === 'pending')
    .sort((a, b) => a.startTime - b.startTime)
    .map(a => ({ task: a.description, tokens: a.tokenCount, usd: a.cost?.usd }))

const AGENT_ROWS = 3
const TASK_CELLS = 16
// Fixed columns: a growing count must not resize the dock.
const agentSeg = ({ task, tokens: n, usd: cost }: AgentRow): Seg => {
  const name = [...task.replace(/[\s\p{Cc}]+/gu, ' ').trim()]
  const clipped = name.length > TASK_CELLS ? `${name.slice(0, TASK_CELLS - 1).join('')}…` : name.join('')
  return {
    text: `    ${clipped.padEnd(TASK_CELLS)} ${tokens(n).padStart(5)}${cost === undefined ? '' : ` ${`~${usd(cost)}`.padStart(6)}`}`,
    dim: true,
  }
}

/** One block a value, each as tall as its share of the largest. */
export const spark = (xs: readonly number[]) => {
  const max = Math.max(...xs)
  return xs.map(x => '▁▂▃▄▅▆▇█'[max > 0 ? Math.min(7, Math.floor((x / max) * 8)) : 0]).join('')
}

export const bar = (pct: number, cells: number) => {
  const filled = Math.min(cells, Math.round((pct / 100) * cells))
  return '▰'.repeat(filled) + '▱'.repeat(cells - filled)
}

/** One sweep's length, in ms, at any width: a wide pane and a narrow strip move in step. */
export const SWEEP_MS = 1600

/** A bar `ms` into a turn, as segments: a comet sweeps it out and back. */
const comet = ({ text, ...style }: Seg, ms: number): Seg[] => {
  const base = [...text]
  const cells = base.length
  if (cells < 2) return [{ text, ...style }]
  const p = (ms % (2 * SWEEP_MS)) / SWEEP_MS // 0..2: out, then back
  const isOut = p < 1
  const head = Math.round((isOut ? p : 2 - p) * (cells - 1))
  const back = isOut ? -1 : 1 // toward the cells it just left
  // theme keys, not raw colors: they stay legible on light and dark themes
  const TAIL: readonly Omit<Seg, 'text'>[] = [{ color: 'claude' }, { color: 'claude' }, { color: 'claude', dim: true }]
  const cell = (c: string, i: number): Seg => {
    const d = (i - head) * back
    return d >= 0 && d < TAIL.length ? { text: '▰', ...TAIL[d] } : { text: c, ...style }
  }
  // adjacent cells of one style merge into one segment
  return base.map(cell).reduce<Seg[]>((out, g) => {
    const last = out.at(-1)
    if (last && last.color === g.color && last.dim === g.dim) last.text += g.text
    else out.push({ ...g })
    return out
  }, [])
}

/** `claude-opus-5-5[1m]` or a Bedrock/OpenRouter/LiteLLM id → `opus 5.5`; other ids lose only prefixes, suffixes and dates. */
export const modelName = (id: string) => {
  const bare = id
    .replace(/\[.*\]$/, '')
    .replace(/^.*\//, '')
    .replace(/^(?:[\w-]+\.)*anthropic\./, '')
    .replace(/^claude-/, '')
    .replace(/(?:[-@]\d{8}|-v\d+(?::\w+)*|:[a-z]+)+$/, '')
  const [, family, major, minor] = /^(\D+?)-(\d+)(?:[-.](\d+))?$/.exec(bare) ?? []
  if (family) return `${family} ${major}${minor ? `.${minor}` : ''}`
  const [, maj, min, legacy] = /^(\d+)(?:[-.](\d+))?-(opus|sonnet|haiku)$/.exec(bare) ?? []
  return legacy ? `${legacy} ${maj}${min ? `.${min}` : ''}` : bare
}

/** Green, yellow, red as `pct` nears `at`: context heats against the auto-compact point, not the full window. */
export const heat = (pct: number, at = 100) => {
  const r = (pct * 100) / at
  return r >= 85 ? 'red' : r >= 60 ? 'yellow' : 'green'
}

/** The context percent's color; undefined before the first measure. */
export const contextHeat = ({ context, compactAt }: Pick<Band, 'context' | 'compactAt'>) =>
  context.percent === undefined ? undefined : heat(context.percent, compactAt)

const BREATH_MS = 2400
/** True on the dim half of a slow breath: `(1 - cos)/2` below one half. */
export const exhale = (ms: number) => (1 - Math.cos((2 * Math.PI * ms) / BREATH_MS)) / 2 < 0.5

// Claude Code's own spinner glyphs, out and back
const SPIN = [...'·✢✳✶✻✶✳✢']
const GLYPH_MS = 120

/** The segments `ms` into their motion; without this they are the still frame. No motion changes a width. */
export const animate = (segs: readonly Seg[], ms: number): Seg[] =>
  segs.flatMap(({ move, ...g }): Seg[] => {
    if (move === 'comet') return comet(g, ms)
    if (move === 'spin') return [{ ...g, text: g.text.replace(/[◈…]/, SPIN[Math.floor(ms / GLYPH_MS) % SPIN.length]!) }]
    return [move === 'breath' && exhale(ms) ? { ...g, dim: true } : g]
  })

/** Marks a segment to move while `isOn`. */
const moving = (seg: Seg, move: Motion, isOn: boolean | undefined): Seg => (isOn ? { ...seg, move } : seg)

/** The side pane's title: the badge, then the context percent. */
export const title = (b: Band): Seg[] => {
  const pct = b.context.percent
  return [
    moving({ text: ' ◈ ', color: 'black', bg: 'cyan' }, 'spin', b.isRunning),
    { text: ' ' },
    percent(b, pct === undefined ? { dim: true } : { color: contextHeat(b) }),
  ]
}

const percent = ({ context, isUrgent }: Band, style: Omit<Seg, 'text'>) =>
  moving({ text: context.percent === undefined ? '–' : `${context.percent}%`, ...style }, 'breath', isUrgent)

/** The context gauge; a comet sweeps it while the main turn runs. */
export const gauge = (b: Band, cells: number): Seg => {
  const color = contextHeat(b)
  return moving({ text: bar(b.context.percent ?? 0, cells), ...(color === undefined ? { dim: true } : { color }) }, 'comet', b.isRunning)
}

export const DOWN: Headroom = {
  isUp: false,
  isReadable: true,
  requests: 0,
  tokensSaved: 0,
  usdSaved: 0,
  savingsPct: 0,
  cacheUsd: 0,
  base: null,
}

/** The proxy answered, but not with the stats shape this mod knows. */
export const UNREADABLE: Headroom = { ...DOWN, isUp: true, isReadable: false }

const at = (value: unknown, ...path: string[]) =>
  path.reduce<unknown>(
    (o, k) => (typeof o === 'object' && o !== null ? (o as Record<string, unknown>)[k] : undefined),
    value,
  )

/** The proxy's `/stats` body as totals, or null when it lacks a numeric field. */
export const parse = (text: string): Headroom | null => {
  let json: unknown
  try {
    json = JSON.parse(text)
  } catch {
    return null
  }
  const n = [
    at(json, 'summary', 'api_requests'),
    at(json, 'summary', 'compression', 'total_tokens_removed'),
    at(json, 'summary', 'cost', 'total_saved_usd'),
    at(json, 'summary', 'cost', 'savings_pct'),
    at(json, 'summary', 'cost', 'provider_cache_discount_usd'),
  ]
  if (!n.every((v): v is number => typeof v === 'number' && Number.isFinite(v))) return null
  const [requests, tokensSaved, usdSaved, savingsPct, cacheUsd] = n as number[]
  return {
    ...DOWN,
    isUp: true,
    requests: requests!,
    tokensSaved: tokensSaved!,
    usdSaved: usdSaved!,
    savingsPct: savingsPct!,
    cacheUsd: cacheUsd!,
  }
}

/** The proxy's `/health` body: whether it is headroom, and its version. */
export const health = (text: string) => {
  let json: unknown
  try {
    json = JSON.parse(text)
  } catch {
    return { isHeadroom: false, version: undefined }
  }
  const service = at(json, 'service')
  const version = at(json, 'version')
  return {
    // headroom before `service` existed still answers with its version
    isHeadroom: typeof service === 'string' ? service.startsWith('headroom') : typeof version === 'string',
    version: typeof version === 'string' ? version : undefined,
  }
}

/** PyPI's latest `headroom-ai` release, or undefined when the body is not a plain release version. */
export const latestRelease = (text: string) => {
  let json: unknown
  try {
    json = JSON.parse(text)
  } catch {
    return undefined
  }
  const v = at(json, 'info', 'version')
  return typeof v === 'string' && /^\d+(\.\d+)*$/.test(v) ? v : undefined
}

/** Dotted numeric versions: whether `a` is after `b`. */
export const isNewer = (a: string, b: string) => {
  const [x, y] = [a, b].map(v => v.split('.').map(n => Number.parseInt(n, 10) || 0))
  for (let i = 0; i < Math.max(x!.length, y!.length); i++) {
    const d = (x![i] ?? 0) - (y![i] ?? 0)
    if (d) return d > 0
  }
  return false
}

export const ZERO: Totals = { requests: 0, tokensSaved: 0, usdSaved: 0 }

/** The baseline to count from: the proxy's counters falling means it restarted, so count from zero. */
export const rebase = (base: Totals, fresh: Totals): Totals => (fresh.requests < base.requests ? ZERO : base)

export const sinceStart = (h: Headroom) => ({
  tokens: h.tokensSaved - (h.base?.tokensSaved ?? h.tokensSaved),
  usd: h.usdSaved - (h.base?.usdSaved ?? h.usdSaved),
  requests: h.requests - (h.base?.requests ?? h.requests),
})

export type Band = {
  model: string
  level: string | number | undefined
  version: string | undefined
  context: { percent?: number; tokens?: number; window: number }
  /** Percent of the window where auto-compact fires, when known. */
  compactAt?: number
  cost: number | undefined
  /** Milliseconds since the session began, wall clock. */
  elapsed?: number
  /** What the last main turns cost each, oldest first. */
  turns?: readonly number[]
  /** Estimated turns remaining before compaction. */
  turnsLeft?: number
  /** Top used context categories from local breakdown. */
  categories?: readonly CategoryStat[]
  /** Subscription or gateway rate-limit windows. */
  rateLimits?: readonly SessionRateLimit[]
  /** Current wall-clock ms, for rate-limit reset countdowns. */
  now?: number
  /** The subagents at work. */
  agents?: readonly AgentRow[]
  /** Remaining prompt-cache warmth in ms (0 = cold, undefined = none yet or turn active). */
  cacheMs?: number
  /** Tokens the next request caches again once the cache is cold. */
  recacheTokens?: number
  /** Why the latest cache miss happened. */
  missCause?: string
  /** 'other': ANTHROPIC_BASE_URL is not a headroom proxy, so the band leaves the proxy out. */
  stats: Headroom | null | 'other'
  /** The main turn runs: the glyph spins and the comet sweeps. */
  isRunning?: boolean
  /** Context is high or a compaction waits: the percent breathes. */
  isUrgent?: boolean
}

type Motion = 'spin' | 'comet' | 'breath'
export type Seg = { text: string; color?: string; bg?: string; dim?: true; move?: Motion }

/** What a tier shows, richest first; `fit` takes the first that fits the width. */
export const TIERS = [
  { cells: 10, tokens: true, version: true, saved: true, requests: true, totals: true },
  { cells: 10, tokens: true, version: true, saved: true, requests: true, totals: false },
  { cells: 10, tokens: true, version: false, saved: true, requests: false, totals: false },
  { cells: 6, tokens: false, version: false, saved: true, requests: false, totals: false },
  { cells: 0, tokens: false, version: false, saved: false, requests: false, totals: false },
] as const

type Tier = (typeof TIERS)[number]

const proxySegs = (stats: Headroom | null, t: Tier, isRunning?: boolean): Seg[] => {
  if (stats === null) return [moving({ text: '…', dim: true }, 'spin', isRunning)]
  if (!stats.isReadable) return [{ text: '● stats?', color: 'yellow' }]
  if (stats.requests === 0 && !stats.isUp) return [{ text: '○ proxy down', color: 'red' }]
  const color = stats.isUp ? undefined : 'yellow'
  const dot = stats.isUp ? '●' : '○'
  if (!t.saved) return [{ text: dot, color }]
  const since = sinceStart(stats)
  const detail = [
    t.requests && ` · ${since.requests}req`,
    t.totals &&
      ` │ Σ ↓${tokens(stats.tokensSaved)} ${usd(stats.usdSaved)} (${Math.round(stats.savingsPct)}%) + ${usd(stats.cacheUsd)} cache`,
  ]
    .filter(Boolean)
    .join('')
  return [
    // Δ: all proxy traffic since this session started, other sessions' too
    { text: `${dot} ${stats.isUp ? '' : 'down '}Δ↓${tokens(since.tokens)} ${usd(since.usd)}`, color },
    ...(detail ? [{ text: detail, dim: true as const }] : []),
  ]
}

/** The band's two halves: the model and context, then the proxy (empty for another proxy). */
const halves = (b: Band, t: Tier): [Seg[], Seg[]] => {
  const { model, level, version, context, cost, agents, stats, isRunning } = b
  const tail = [
    t.tokens && `${tokens(context.tokens ?? 0)}/${tokens(context.window)}`,
    cost && `~${usd(cost)}`,
    t.saved && agents?.length ? `⚡${agents.length}` : '',
  ]
    .filter(Boolean)
    .join(' · ')
  const color = contextHeat(b)
  const style: Omit<Seg, 'text'> = color === undefined ? { dim: true } : { color }
  const bars = t.cells ? [gauge(b, t.cells), { text: '  ', ...style }] : []

  return [
    [
      { text: `󰧑 ${level === undefined ? model : `${model} ${level}`} │ ◧ `, dim: true },
      ...bars,
      percent(b, style),
      { text: tail && ` ${tail}`, dim: true },
    ],
    stats === 'other'
      ? []
      : [
          moving({ text: `◈ ${t.version && version !== undefined ? `headroom@${version} ` : ''}`, dim: true }, 'spin', isRunning),
          ...proxySegs(stats, t, isRunning),
        ],
  ]
}

export const segments = (band: Band, t: Tier): Seg[] => {
  const [head, proxy] = halves(band, t)
  return proxy.length ? [...head, { text: ' │ ', dim: true }, ...proxy] : head
}

// Code points, not terminal cells: every glyph used (the Nerd Font brain too) is one cell wide outside
// CJK-ambiguous locales, and `Text wrap="truncate-end"` catches an overflow elsewhere.
export const width = (segs: readonly Seg[]) => segs.reduce((n, g) => n + [...g.text].length, 0)

/** The richest tier within `room` columns; the leanest when none fits (Text truncates it). */
export const fit = (band: Band, room: number) => {
  const all = TIERS.map(t => segments(band, t))
  return all.find(s => width(s) <= room) ?? all.at(-1) ?? []
}

/** The band in one row, or in two (model and context, then the proxy) before a leaner tier drops facts. */
export const stack = (band: Band, room: number): Seg[][] => {
  for (const t of TIERS) {
    const one = segments(band, t)
    if (width(one) <= room) return [one]
    const two = halves(band, t).filter(h => h.length)
    if (two.every(h => width(h) <= room)) return two
  }
  return [fit(band, room)]
}

/** The band as lines for the side pane, one fact per line; the pane's header draws the context percent and bar. */
export const rows = ({
  model,
  level,
  version,
  context,
  cost,
  elapsed,
  turns = [],
  turnsLeft: remaining,
  categories,
  rateLimits,
  now = 0,
  agents,
  cacheMs,
  recacheTokens,
  missCause: miss,
  stats,
  isRunning,
}: Band): Seg[][] => {
  const tail = [
    `${tokens(context.tokens ?? 0)}/${tokens(context.window)}`,
    cost && `~${usd(cost)}`,
    remaining !== undefined && `~${remaining}t`,
  ]
    .filter(Boolean)
    .join(' · ')
  // the cost of each recent turn: a climb is context growing or a cold cache, a drop is a compaction
  const trend = turns.length < 2 ? [] : [[{ text: `  ${spark(turns)} ${usd(turns.at(-1)!)}/turn`, dim: true as const }]]
  const cats = categories?.length
    ? [[{ text: `  ${categories.map(c => `${c.name} ${tokens(c.tokens)}`).join(' · ')}`, dim: true as const }]]
    : []
  const cache =
    cacheMs === undefined
      ? []
      : [[{
          text:
            cacheMs > 0
              ? `  ⛁ warm ${duration(cacheMs)}`
              : `  ⛁ cold${recacheTokens ? ` · ${tokens(recacheTokens)} recache` : ''}`,
          // the next turn re-writes the cache at a higher rate: flag it, not dim it
          ...(cacheMs < CACHE_WARN_MS ? { color: 'yellow' } : { dim: true as const }),
        }]]
  const misses = cacheMs === undefined || !miss ? [] : [[{ text: `  ⛁ miss: ${miss}`, dim: true as const }]]
  const running = agents?.length
    ? [
        [{ text: `  ⚡ ${agents.length} agent${agents.length === 1 ? '' : 's'}`, color: 'cyan' }],
        ...agents.slice(0, AGENT_ROWS).map(a => [agentSeg(a)]),
      ]
    : []
  const limits = (rateLimits ?? []).map(r => rateLimitSegs(r, now))
  const lines: Seg[][] = [
    [{ text: `◧ ${tail}`, dim: true }],
    ...cats,
    ...(elapsed === undefined ? [] : [[{ text: `  ⏱ ${duration(elapsed)}`, dim: true as const }]]),
    ...cache,
    ...misses,
    ...trend,
    ...running,
    ...limits,
    [{ text: `󰧑 ${level === undefined ? model : `${model} ${level}`}`, dim: true }],
  ]
  if (stats === 'other') return lines
  lines.push([{ text: `◈ headroom${version === undefined ? '' : `@${version}`}`, dim: true }])
  if (stats === null) return [...lines, [moving({ text: '  …', dim: true }, 'spin', isRunning)]]
  if (!stats.isReadable) return [...lines, [{ text: '  ● stats?', color: 'yellow' }]]
  if (stats.requests === 0 && !stats.isUp) return [...lines, [{ text: '  ○ proxy down', color: 'red' }]]
  const since = sinceStart(stats)
  return [
    ...lines,
    [{ text: `  ${stats.isUp ? '●' : '○ down'} Δ↓${tokens(since.tokens)} ${usd(since.usd)}`, color: stats.isUp ? undefined : 'yellow' }],
    [{ text: `    ${since.requests} requests`, dim: true }],
    [{ text: `  Σ ↓${tokens(stats.tokensSaved)} ${usd(stats.usdSaved)} (${Math.round(stats.savingsPct)}%)`, dim: true }],
    [{ text: `  + ${usd(stats.cacheUsd)} cache discount`, dim: true }],
  ]
}

/** The narrowest dock that shows every line whole; the engine floors it at 24. */
export const paneColumns = (lines: readonly Seg[][]) => Math.max(...lines.map(width))

export const MAX_TOPICS = 4 // the ask dialog takes 2-4 options
const DIGEST_CHARS = 24_000

export const digest = (messages: readonly SessionMessage[]) =>
  messages
    .filter(m => m.text)
    .map(m => `${m.role}: ${m.text.slice(0, 400)}`)
    .join('\n')
    .slice(-DIGEST_CHARS)

export const TOPICS_SCHEMA = {
  type: 'object',
  properties: { topics: { type: 'array', items: { type: 'string' } } },
  required: ['topics'],
  additionalProperties: false,
}

/** The model's reply, `{ topics }` or a bare list, as 2-4 labels; undefined when it is not that. */
export const parseTopics = (text: string) => {
  const json: unknown = JSON.parse(text.replace(/^```(?:json)?|```$/gm, '').trim())
  const list = Array.isArray(json) ? json : at(json, 'topics')
  if (!Array.isArray(list) || !list.every((t): t is string => typeof t === 'string')) return undefined
  // the ask dialog joins its answer with commas, so a label holds none
  const labels = list.map(t => t.replaceAll(',', ' ').trim()).filter(Boolean)
  return labels.length >= 2 && labels.length <= MAX_TOPICS ? labels : undefined
}

/** `answer` is the picked labels joined by commas, plus any text typed under "Other". */
export const compactInstructions = (topics: string[], answer: string) => {
  const picked = answer.split(',').map(s => s.trim()).filter(Boolean)
  const kept = topics.filter(t => picked.includes(t))
  const dropped = topics.filter(t => !kept.includes(t))
  const other = picked.filter(p => !topics.includes(p)).join(', ')
  return [
    kept.length && `Keep in full detail: ${kept.join('; ')}.`,
    dropped.length && `Reduce to one line each, or drop: ${dropped.join('; ')}.`,
    other && `Also: ${other}.`,
  ]
    .filter(Boolean)
    .join(' ')
}
