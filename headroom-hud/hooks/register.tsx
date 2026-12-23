import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, RenderElement, RenderInput, SessionContextUsage } from 'claude-code'

import type { CategoryStat, ContextLimits, Headroom, Totals } from '../types'
import {
  type Band,
  type HudConfig,
  type Seg,
  CONFIG_KEYS,
  DEFAULT_CONFIG,
  DOWN,
  gauge,
  agentRows,
  missCause,
  MAX_TOPICS,
  TOPICS_SCHEMA,
  title,
  width,
  UNREADABLE,
  cacheRemaining,
  compactInstructions,
  digest,
  effectiveContext,
  health,
  isNewer,
  latestRelease,
  modelName,
  NO_SPEND,
  positiveNumber,
  record,
  contextHeat,
  parse,
  parseConfig,
  parseTopics,
  rebase,
  paneColumns,
  rows,
  stack,
  topCategories,
  turnsLeft,
} from './lib'
import { line } from './line'

const DEFAULT_PROXY = 'http://127.0.0.1:8787'
const RELEASES = 'https://pypi.org/pypi/headroom-ai/json'
const POLL_MS = 15_000
const PROXY_TIMEOUT_MS = 5_000 // under one poll, so a hung proxy reads as down before the next
const TOPICS_TIMEOUT_MS = 20_000 // `/compact` waits on this, then compacts without topics
const BASE_TTL_MS = 7 * 24 * 3600_000 // a saved baseline outlives its session by this much

const headroom = atom({ plugin: 'headroom-hud', key: 'headroom' } as const, null)
const spend = atom({ plugin: 'headroom-hud', key: 'spend' } as const, NO_SPEND)
const warned = atom({ plugin: 'headroom-hud', key: 'warned' } as const, false)
const other = atom({ plugin: 'headroom-hud', key: 'other' } as const, false)
const nudge = atom({ plugin: 'headroom-hud', key: 'nudge' } as const, false)
const queued = atom({ plugin: 'headroom-hud', key: 'queued' } as const, null)
const dismissed = atom({ plugin: 'headroom-hud', key: 'dismissed' } as const, false)
// per session, unlike `$.store`; kept with the transcript, so a reload or resume shows it before the first request
const effort = atom({ plugin: 'headroom-hud', key: 'effort' } as const, null)

const TOOL_ID = 'mcp__headroom-hud__compact'
const PANE = 'hud'
/** When the main turn started; undefined while none runs. */
let turnAt: number | undefined
const COMPACT = '[compact]'
const PAD = 1 // cells between the dock's borders and the text, each side

let version: string | undefined
/** This mod's own version, from its plugin.json; the pane's corner shows it. */
let modVersion: string | undefined
/** Live visibility & behavior config; initialized from `options` and updated on `config.set`. */
let config: HudConfig = { ...DEFAULT_CONFIG }
/** Effective context window / auto-compact threshold resolved from engine breakdown or settings/env. */
let contextLimits: ContextLimits | undefined
/** Top used context categories from the last local summary breakdown. */
let categories: CategoryStat[] | undefined
// The main loop sent a request since the last poll; while idle, /stats is not fetched.
let isStale = true
// The dock width last asked for; the pane asks again when its widest line changes.
let asked: number | undefined

// a compaction re-writes its summary at the cache-write rate and pays back only after ~50 turns: nudge late
const COMPACT_AT = 90
const REARM_BELOW = 65

/** Resolves effective context window, auto-compact threshold, and top categories without API calls. */
const refreshLimits = async ($: EngineInterface, fallbackWindow?: number) => {
  const summary = await $.session.usage({ breakdown: 'summary' }).catch(() => undefined)
  const b = summary?.context.breakdown
  if (b) {
    contextLimits = { window: b.rawMaxTokens, threshold: b.autoCompactThreshold }
    categories = topCategories(b.categories)
    return
  }
  const envWin = positiveNumber(await $.env.get('CLAUDE_CODE_AUTO_COMPACT_WINDOW').catch(() => undefined))
  const setWin = positiveNumber(await $.settings.read({ key: 'autoCompactWindow' }).catch(() => undefined))
  const win = envWin ?? setWin
  const pctOverride = positiveNumber(await $.env.get('CLAUDE_AUTOCOMPACT_PCT_OVERRIDE').catch(() => undefined))
  const baseWin = win ?? summary?.context.window ?? fallbackWindow
  const threshold =
    pctOverride !== undefined && baseWin !== undefined
      ? Math.round((baseWin * Math.min(100, pctOverride)) / 100)
      : undefined
  contextLimits = win !== undefined || threshold !== undefined ? { window: win, threshold } : undefined
}

const warnContext = async ($: EngineInterface, rawContext?: SessionContextUsage) => {
  const raw = rawContext ?? (await $.session.usage()).context
  const { context, nudgeAt } = effectiveContext(raw, contextLimits, COMPACT_AT)
  const pct = context.percent ?? 0
  const rearm = Math.min(REARM_BELOW, Math.max(0, nudgeAt - 15))
  const hasWarned = await read($, warned)
  if (pct >= nudgeAt && !hasWarned) {
    await update($, warned, () => true)
    await update($, nudge, () => true)
    $.ui.toast(`◧ context ${pct}% — at the next task boundary, prefer /clear and a short handoff; /compact only to continue this task`)
  } else if (pct < rearm && hasWarned) {
    await update($, warned, () => false)
    await update($, nudge, () => false)
  }
}

/** Drops the legacy shared keys and baselines of sessions older than BASE_TTL_MS. */
const pruneBases = async ($: EngineInterface, now: number) => {
  for (const key of await $.store.keys()) {
    const at = key === 'base' || key === 'effort' ? 0 : key.startsWith('base:') ? Number(key.slice(5)) : now
    if (now - at > BASE_TTL_MS) await $.store.delete(key)
  }
}

/** Toasts once per release when PyPI has a newer headroom than the proxy runs. */
const checkUpdate = async ($: EngineInterface) => {
  if (version === undefined || (await read($, other))) return
  const latest = latestRelease((await $.http.fetch(RELEASES, { timeoutMs: PROXY_TIMEOUT_MS })).text)
  // the store is shared: one toast per release across sessions
  if (!latest || !isNewer(latest, version) || (await $.store.get('notified')) === latest) return
  await $.store.set('notified', latest)
  $.ui.toast(`◈ headroom ${latest} is out; the proxy runs ${version}`)
}

const band = async ($: EngineInterface): Promise<Band> => {
  const { context: rawContext, cost, startedAt, rateLimits, promptCache } = await $.session.usage()
  const { context, nudgeAt, threshold } = effectiveContext(rawContext, contextLimits, COMPACT_AT)
  const isOther = !config.showProxy || (await read($, other))
  const now = await $.clock.now()
  const s = await read($, spend)
  const agents = config.showAgents ? agentRows(await $.agent.list().catch(() => [])) : []
  return {
    isRunning: turnAt !== undefined,
    // the percent breathes while context is high or a compaction waits
    isUrgent: (context.percent ?? 0) >= nudgeAt || (await read($, queued)) !== null,
    elapsed: config.showElapsed ? now - startedAt : undefined,
    turns: config.showCost ? s.turns : [],
    turnsLeft: config.showTurnsLeft ? turnsLeft(context.tokens, threshold ?? context.window, s.growth) : undefined,
    categories: config.showCategories ? categories : undefined,
    rateLimits: config.showRateLimits ? rateLimits : [],
    now,
    agents: config.showCost ? agents : agents.map(({ task, tokens }) => ({ task, tokens })),
    cacheMs: config.showCache && turnAt === undefined ? cacheRemaining(promptCache, now) : undefined,
    recacheTokens: promptCache?.recacheTokens,
    missCause: missCause(promptCache),
    model: modelName(await $.session.model()),
    level: (await read($, effort)) ?? undefined,
    version,
    context,
    compactAt: threshold !== undefined && context.window > 0 ? Math.round((threshold / context.window) * 100) : undefined,
    cost: config.showCost ? cost?.usd : undefined,
    stats: isOther ? 'other' : await read($, headroom),
  }
}

/** Compacts with what the model asked to keep, once no agent runs and the person agrees. */
const runQueued = async ($: EngineInterface) => {
  const keep = await read($, queued)
  if (keep === null) return
  const agents = await $.agent.list()
  if (agents.some(a => a.status === 'running' || a.status === 'pending')) return // retried at the next turn end
  await update($, queued, () => null)
  const answer = await $.ui.ask(`Compact now, keeping: ${keep}?`, { options: ['Compact', 'Not now'], header: 'Compact' })
  // `ui.ask` rejects on dismissal, a decline; `session.compact` rejects while a turn runs, so queue it again
  if (answer === 'Compact')
    await $.session.compact({ instructions: keep }).catch(async () => {
      await update($, queued, () => keep)
      $.ui.toast('◧ compaction failed; asking again after the next turn')
    })
}

/** Asks which topics a compaction keeps, as instructions; '' when the model gives no topics. Rejects on dismissal. */
const pickKeep = async ($: EngineInterface) => {
  const reply = await $.model.complete({
    model: 'haiku',
    timeoutMs: TOPICS_TIMEOUT_MS,
    // a provider may ignore the schema, so the prompt states the shape too
    schema: TOPICS_SCHEMA,
    prompt: `List the 2 to ${MAX_TOPICS} main topics of this session as short labels. Reply with JSON only: {"topics": ["..."]}.\n\n${digest(await $.session.messages())}`,
  })
  const topics = reply.isAnswered ? parseTopics(reply.text) : undefined
  if (!topics) return ''
  const answer = await $.ui.ask('Which topics must the compaction keep?', { options: topics, header: 'Compact', multiSelect: true })
  return compactInstructions(topics, answer)
}

// The engine skips this plugin's own `command.run` hook for a run it starts, so the button asks here.
const compactNow = async ($: EngineInterface) => {
  const instructions = await pickKeep($).catch(() => '')
  await $.session.compact(instructions ? { instructions } : {})
}

const pressCompact = ($: EngineInterface) => () =>
  void compactNow($).catch((err: unknown) => $.ui.toast(`◧ compaction failed: ${err instanceof Error ? err.message : err}`))

/** The button stays dim while context is green: it asks for a press only once compaction nears. */
const buttonStyle = (b: Band) => {
  const color = contextHeat(b)
  return color === undefined || color === 'green' ? { dimColor: true } : { color }
}

/** Cells the compact button takes after a row: the gap, then the label. */
const BUTTON_CELLS = 1 + COMPACT.length

type DrawLine = (key: string, segs: readonly Seg[], room: number) => RenderElement

/** Draws a line; one that moves draws its own frames in a `Client`, where the surface has one, else it stays still. */
const liner = ($: EngineInterface, e: RenderInput): DrawLine => {
  const Client = e.surface === 'terminal' || e.surface === 'desktop' ? $.ui.resolve(e).Client : undefined
  return (key, segs, room) =>
    Client && segs.some(g => g.move) ? (
      // a new turn takes a new key, so its motion starts from the first frame
      <Client
        key={`${key}-${turnAt ?? 'idle'}`}
        module="./motion.tsx"
        // a `Client` refuses a prop that holds undefined, as a segment without a color does
        props={JSON.parse(JSON.stringify(segs))}
        height={1}
        // cells are the terminal's; elsewhere the region fits what it draws
        width={e.surface === 'terminal' ? Math.max(1, Math.min(width(segs), room)) : undefined}
      />
    ) : (
      line($.ui.resolve(e), segs, key)
    )
}

/** The band as the strip: one row, or two before it drops facts; the first row ends in the compact button. */
const strip = ($: EngineInterface, e: RenderInput, b: Band, bodyColumns: number) => {
  const { Box, Button, Text } = $.ui.resolve(e)
  const draw = liner($, e)
  const room = bodyColumns - BUTTON_CELLS
  return (
    <Box flexDirection="column">
      {stack(b, room).map((segs, i) => (
        <Box key={`${i}`} flexDirection="row" gap={1}>
          {draw(`line${i}`, segs, room)}
          {i === 0 && (
            <Button key="compact" plain label={COMPACT} onPress={pressCompact($)}>
              <Text {...buttonStyle(b)}>{COMPACT}</Text>
            </Button>
          )}
        </Box>
      ))}
    </Box>
  )
}

export const register: Register = (on, options) => {
  config = parseConfig(options)

  // Live-update HUD visibility when toggled in `/config` without needing `/reload-plugins`.
  on('config.set', async ($, e, next) => {
    const res = await next(e)
    const field = e.key.startsWith('headroom-hud.') ? e.key.slice('headroom-hud.'.length) : undefined
    if (res.deny === undefined && field && typeof res.value === 'boolean' && (CONFIG_KEYS as readonly string[]).includes(field)) {
      config = { ...config, [field]: res.value }
      $.ui.invalidate('ui.render')
    }
    return res
  }).catch((_$, e, next) => next(e))
  // `/compact` asks which topics to keep; any failure leaves the compaction as it was.
  // On `command.run`: a builtin plugin's `session.compact` hook continues past the user tier.
  on('command.run', { command: 'compact' }, async ($, e, next) => {
    if (e.args.trim()) return next(e)
    const args = await pickKeep($).catch(() => '')
    return next(args ? { ...e, args } : e)
  }).catch((_$, e, next) => next(e))

  // The model knows when work is at a seam; the band knows the context fill.
  on('tool.call', { tool: TOOL_ID }, async ($, e) => {
    if (e.agentId !== undefined) return { deny: 'Only the main conversation can ask for a compaction.' }
    const keep = typeof e.keep === 'string' ? e.keep.trim() : ''
    if (!keep) return { deny: '`keep` must say what the summary keeps.' }
    await update($, queued, () => keep)
    return { result: 'Queued. When this turn ends, the user is asked to compact. Finish your answer.' }
  })

  on('prompt.submit', async ($, e, next) => {
    if (e.command || e.isMeta || !(await read($, nudge))) return next(e)
    await update($, nudge, () => false)
    const { context } = effectiveContext((await $.session.usage()).context, contextLimits, COMPACT_AT)
    const line = `Context is ${context.percent ?? '?'}% full. Do not queue a compaction mid-task. At the next seam (task done, nothing half-edited), suggest the user run /clear with a short handoff. Call ${TOOL_ID}, with what the summary must keep, only if the work must continue in this session.`
    return next({ ...e, context: [...(e.context ?? []), line] })
  }).catch((_$, e, next) => next(e))

  on('session.measure', async ($, e, next) => {
    if (e.changed.includes('context')) await refreshLimits($, e.context.window).catch(() => {})
    await warnContext($, e.context)
    $.ui.invalidate('ui.render')
    return next(e)
  })

  on('session.start', async ($, e, next) => {
    // a trailing slash would ask `//health`, which headroom answers 404, and the band would drop the proxy
    const proxy = ((await $.env.get('ANTHROPIC_BASE_URL')) ?? DEFAULT_PROXY).replace(/\/+$/, '')
    const { startedAt, cost, context } = await $.session.usage()
    await refreshLimits($, context.window).catch(() => {})
    // count turns from here: the session's earlier cost is no turn's
    if (cost) await update($, spend, s => (s.turns.length ? s : { prev: cost.usd, turns: [], prevTokens: context.tokens, growth: [] }))
    const baseKey = `base:${startedAt}` // per session: concurrent sessions share the store
    await pruneBases($, await $.clock.now())
    // plugin.json's version is a string field, as /health's is; a failed read leaves the corner empty
    modVersion = await $.fs
      .read(`${$.plugin.root}/.claude-plugin/plugin.json`)
      .then(text => health(text).version)
      .catch(() => undefined)
    await $.command.register({ name: 'hud', description: 'Show or hide the headroom side pane.', immediate: true }).catch(() => {})
    // the band works without the tool: a failed register leaves only the toast
    await $.tool
      .register({
      name: 'compact',
      description:
        'Queue a compaction of this conversation. Never call it mid-task. At a seam (a task is done and nothing is half-edited), prefer to suggest /clear with a short handoff; call this only when the work must continue in this session. The user confirms after your turn ends.',
      inputSchema: {
        type: 'object',
        properties: { keep: { type: 'string', description: 'What the summary must keep in full: open tasks, decisions, paths.' } },
        required: ['keep'],
      },
      isDeferred: true,
      })
      .catch(() => {})

    // false when the proxy answered but is not headroom; undefined when it did not answer.
    const checkHealth = () =>
      $.http
        .fetch(`${proxy}/health`, { timeoutMs: PROXY_TIMEOUT_MS })
        .then(r => {
          const h = health(r.text)
          version = h.version ?? version
          return h.isHeadroom
        })
        .catch(() => undefined)

    const pollProxy = async () => {
      const prev = await read($, headroom)
      // version changes only when the proxy restarts: ask again only after it was down
      if (version === undefined || !prev?.isUp) {
        if ((await checkHealth()) === false) {
          await update($, other, () => true)
          return
        }
      }
      if (isStale || !prev?.isUp) {
        isStale = false
        const fresh = await $.http
          .fetch(`${proxy}/stats`, { timeoutMs: PROXY_TIMEOUT_MS })
          .then(r => (r.ok ? (parse(r.text) ?? UNREADABLE) : null))
          .catch((): Headroom | null => null)
        const saved = (await $.store.get(baseKey)) as Totals | undefined
        await update($, headroom, p => {
          if (!fresh) return p ? { ...p, isUp: false, isReadable: true } : DOWN
          if (!fresh.isReadable) return { ...fresh, base: p?.base ?? null }
          const { tokensSaved, usdSaved, requests } = fresh
          const base = p?.base ?? saved ?? { tokensSaved, usdSaved, requests }
          return { ...fresh, base: rebase(base, fresh) }
        })
        const value = await read($, headroom)
        if (value?.base && value.base.requests !== saved?.requests) await $.store.set(baseKey, value.base)
      }
    }
    const poll = async () => {
      if (config.showProxy && !(await read($, other))) await pollProxy()
      // with no proxy too: the session age and the cache countdown move on
      await warnContext($)
      $.ui.invalidate('ui.render')
    }
    // One poll at a time; a failed poll waits for the next tick.
    let busy = false
    const tick = async () => {
      if (busy) return
      busy = true
      try {
        await poll()
      } catch {
        // the band keeps its last value
      } finally {
        busy = false
      }
    }
    $.clock.every(POLL_MS, () => void tick())
    void tick().then(() => checkUpdate($)).catch(() => {})

    return next(e)
  })

  on('turn.step', async function* ($, e, next) {
    if (e.agentId === undefined) isStale = true
    if (e.agentId === undefined && (e.effort ?? null) !== (await read($, effort))) {
      await update($, effort, () => e.effort ?? null, { lasts: 'transcript' })
      $.ui.invalidate('ui.render')
    }
    // an agent's row counts its tokens
    if (e.agentId !== undefined) $.ui.invalidate('ui.render')
    return yield* next(e)
  })

  on('turn.start', async ($, e, next) => {
    if (e.agentId === undefined) turnAt ??= await $.clock.now()
    $.ui.invalidate('ui.render')
    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    if (e.agentId === undefined) {
      turnAt = undefined
      const { cost, context } = await $.session.usage()
      await refreshLimits($, context.window).catch(() => {})
      if (cost) await update($, spend, s => record(s, cost.usd, context.tokens))
    }
    await warnContext($)
    $.ui.invalidate('ui.render')
    const done = await next(e)
    // compact rejects while a turn runs: wait until this one has ended
    if (e.agentId === undefined && e.reason === 'answer') $.clock.after(0, () => void runQueued($).catch(() => {}))
    return done
  })

  // `/hud` toggles the side pane; asked, it is placed at any width.
  on('command.run', { command: 'hud' }, async $ => {
    const isOpen = (await $.ui.panes()).some(p => p.id === PANE)
    if (isOpen) {
      await $.ui.close({ id: PANE })
      await update($, dismissed, () => true)
    } else {
      await update($, dismissed, () => false)
      await $.ui.open({ id: PANE, title: 'Headroom' })
    }
    $.ui.invalidate('ui.render')
    return { text: isOpen ? 'headroom pane closed' : 'headroom pane open' }
  })

  on('ui.close', { id: PANE }, async ($, e, next) => {
    if (e.origin.kind === 'person') await update($, dismissed, () => true)
    $.ui.invalidate('ui.render')
    return next(e)
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    // inline above the prompt the pane has the width, not the height: draw the strip
    const b = await band($)
    if (e.props.placement === 'inline') return strip($, e, b, e.props.bodyColumns)
    const lines = rows(b)
    const head = title(b)
    const need = Math.max(paneColumns(lines), width(head) + BUTTON_CELLS) + 2 * PAD
    // an open of an open id resizes the dock; a width the person dragged to still wins
    if (e.props.placement === 'dock' && need !== asked) {
      asked = need
      void $.ui.open({ id: PANE, title: 'Headroom', columns: need }).catch(() => {})
    }
    const { Box, Button, Text } = $.ui.resolve(e)
    const draw = liner($, e)
    const room = Math.max(0, e.props.bodyColumns - 2 * PAD)
    const isDock = e.props.placement !== 'widget'
    // the title, the gauge and the lines take a row each; the version takes a free row, or none
    const hasRoom = 2 + lines.length < e.props.scroll.bodyRows
    return (
      // docked, the column fills the pane, so the version sits in its bottom-right corner
      // `bodyRows` is every row the body shows: one more overflows, and the version scrolls out of view
      <Box flexDirection="column" paddingX={PAD} minHeight={isDock ? e.props.scroll.bodyRows : undefined}>
        {/* the engine draws no tab title for a lone pane */}
        {/* one row at any width, as `hasRoom` counts it: a narrow dock clips the row instead of wrapping it */}
        <Box key="title" flexDirection="row" gap={1} height={1} overflow="hidden">
          {draw('head', head, room)}
          <Button key="compact" plain label={COMPACT} onPress={pressCompact($)}>
            <Text {...buttonStyle(b)}>{COMPACT}</Text>
          </Button>
        </Box>
        {/* the context gauge, one cell short of the pane's right padding */}
        {draw('gauge', [gauge(b, Math.max(0, room - 1))], room)}
        {lines.map((segs, i) => draw(`line${i}`, segs, room))}
        {isDock && hasRoom && modVersion !== undefined && (
          <Box key="version" flexGrow={1} justifyContent="flex-end" alignItems="flex-end">
            <Text dimColor>v{modVersion}</Text>
          </Box>
        )}
      </Box>
    )
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey) return next(e)

    const pane = (await $.ui.panes()).find(p => p.id === PANE)
    // Unasked, the engine places the pane only from 144 columns, so it docks only with room to spare.
    if (config.autoDock && !pane && e.viewport?.isFullscreen === true && !(await read($, dismissed))) {
      void $.ui
        .open({ id: PANE, title: 'Headroom' })
        .then(() => $.ui.invalidate('ui.render'))
        .catch(() => {})
    }
    if (pane?.isPlaced && pane.isShown) return next(e)

    return strip($, e, await band($), e.props.bodyColumns)
  })
}
