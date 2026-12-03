import { expect, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

// the test runtime has timers; the mod's typings leave them out
declare const setTimeout: (fn: () => void, ms: number) => unknown

const res = (text: string) => ({ value: { status: 200, ok: true, headers: {}, text } })
const STATS = JSON.stringify({
  summary: {
    api_requests: 7,
    compression: { total_tokens_removed: 1200 },
    cost: { total_saved_usd: 0.5, savings_pct: 12.4, provider_cache_discount_usd: 1.25 },
  },
})

const start = async ($: Parameters<TestBody>[0], on: Parameters<TestBody>[1], health: string, proxy = 'http://proxy') => {
  const urls: string[] = []
  const keys: string[] = []
  const state: Record<string, unknown> = {}
  const toasts: string[] = []
  on('ui.toast', (_, e) => {
    toasts.push(e.text)
    return { value: undefined }
  })
  on('state.set', ($, e, next) => {
    state[e.key] = e.value
    return next(e)
  })
  on('env.get', () => ({ value: proxy }))
  on('session.usage', () => ({ value: { startedAt: 1, context: { percent: 10, window: 200_000 }, rateLimits: [] } }))
  on('session.start', (_, e) => e)
  on('clock.now', () => ({ value: Date.now() }))
  on('clock.every', () => new Promise(() => {}))
  on('store.keys', () => ({ value: ['base', `base:${Date.now() - 1e3}`, 'effort'] }))
  on('store.get', () => ({ value: undefined }))
  on('store.set', () => ({ value: undefined }))
  on('store.delete', (_, e) => {
    keys.push(e.key)
    return { value: undefined }
  })
  on('http.fetch', (_, e) => {
    urls.push(e.url)
    return res(e.url.endsWith('/health') ? health : e.url.includes('pypi') ? '{"info":{"version":"0.43.1"}}' : STATS)
  })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await new Promise<void>(r => setTimeout(r, 50))
  return { urls, keys, state, toasts }
}

test('a proxy that is not headroom stops the polling', async ($, on) => {
  const { urls, state } = await start($, on, '{"detail":"Not Found"}')
  expect(urls).toEqual(['http://proxy/health'])
  expect(state.other).toBe(true)
})

test('headroom is polled once, and the legacy shared baseline is dropped', async ($, on) => {
  const { urls, keys, state } = await start($, on, '{"service":"headroom-proxy","version":"0.42.0"}')
  expect(urls.slice(0, 2)).toEqual(['http://proxy/health', 'http://proxy/stats'])
  expect(keys).toEqual(['base', 'effort'])
  expect((state.headroom as { requests: number }).requests).toBe(7)
})

test('a trailing slash on the proxy URL still reaches /health', async ($, on) => {
  const { urls, state } = await start($, on, '{"service":"headroom-proxy","version":"0.42.0"}', 'http://proxy//')
  expect(urls.slice(0, 2)).toEqual(['http://proxy/health', 'http://proxy/stats'])
  expect(state.other).toBeUndefined()
})

test('the main loop effort is kept per session, with the transcript', async ($, on) => {
  const writes: { key: string; value: unknown; lasts?: string }[] = []
  on('state.set', ($, e, next) => {
    writes.push({ key: e.key, value: e.value, lasts: e.lasts })
    return next(e)
  })
  on('ui.invalidate', () => ({ value: undefined }))
  on('turn.step', async function* (_, e) {
    return { turnId: e.turnId, index: e.index, answer: '', toolUses: [], stopReason: 'end_turn' as never, usage: null }
  })
  const step = (effort?: 'high' | 'low') => $.turn.step({ turnId: 't', index: 0, model: 'opus', effort, messageCount: 1 })
  for await (const _ of step('high'));
  for await (const _ of step('high'));
  expect(writes.filter(w => w.key === 'effort')).toEqual([{ key: 'effort', value: 'high', lasts: 'transcript' }])
})

test('a newer headroom on PyPI toasts', async ($, on) => {
  const { urls, toasts } = await start($, on, '{"service":"headroom-proxy","version":"0.42.0"}')
  expect(urls.at(-1)).toContain('pypi.org')
  expect(toasts).toEqual(['◈ headroom 0.43.1 is out; the proxy runs 0.42.0'])
})

const turn = { answer: 'x', durationMs: 1, isAborted: false, turnId: 't', reason: 'answer' } as const
const usage = (percent: number) => () => ({
  value: { startedAt: 1, context: { percent, window: 200_000 }, rateLimits: [] },
})

const compactions = (on: Parameters<TestBody>[1], answer: string) => {
  const kept: (string | undefined)[] = []
  on('turn.complete', () => ({ text: 'done' }))
  on('session.usage', usage(10))
  on('agent.list', () => ({ value: [] }))
  on('clock.after', () => ({ value: undefined }))
  on('tool.call', { tool: 'AskUserQuestion' }, (_, e) => ({
    result: { questions: e.questions, answers: { [e.questions[0]!.question]: answer } },
  }))
  on('session.compact', (_, e) => {
    kept.push(e.instructions)
    return { skip: 'test' }
  })
  return kept
}

test('a compaction the model queues runs after the turn, once the person agrees', async ($, on) => {
  const kept = compactions(on, 'Compact')
  const out = await $.tool.call({ tool: 'mcp__headroom-hud__compact', keep: 'the open issues' })
  expect(out.deny).toBeUndefined()
  expect(kept).toEqual([])
  await $.turn.complete(turn)
  await new Promise<void>(r => setTimeout(r, 50))
  expect(kept).toEqual(['the open issues'])
  await $.turn.complete(turn)
  await new Promise<void>(r => setTimeout(r, 50))
  expect(kept).toEqual(['the open issues'])
})

test('a declined or empty compaction does not run', async ($, on) => {
  const kept = compactions(on, 'Not now')
  expect((await $.tool.call({ tool: 'mcp__headroom-hud__compact', keep: ' ' })).deny).toContain('keep')
  await $.tool.call({ tool: 'mcp__headroom-hud__compact', keep: 'x' })
  await $.turn.complete(turn)
  await new Promise<void>(r => setTimeout(r, 50))
  expect(kept).toEqual([])
})

test('the model hears once that context crossed 90%', async ($, on) => {
  on('turn.complete', () => ({ text: 'done' }))
  on('session.usage', usage(92))
  on('ui.toast', () => ({ value: undefined }))
  on('prompt.submit', (_, e) => ({ text: e.text, context: e.context }))
  await $.turn.complete(turn)
  const submit = () => $.prompt.submit({ text: 'next', wait: false, origin: { kind: 'composer' } })
  expect((await submit()).context?.join('')).toContain('92% full')
  expect((await submit()).context).toBeUndefined()
})

test('settings autoCompactWindow caps the effective window and triggers the nudge on session.measure', async ($, on) => {
  const toasts: string[] = []
  on('ui.toast', (_, e) => {
    toasts.push(e.text)
    return { value: undefined }
  })
  on('env.get', () => ({ value: undefined }))
  on('settings.read', () => ({ value: { autoCompactWindow: 200_000 } }))
  on('session.usage', () => ({
    value: { startedAt: 1, context: { percent: 18, tokens: 184_000, window: 1_000_000 }, rateLimits: [] },
  }))
  on('session.measure', (_, e) => e)
  on('prompt.submit', (_, e) => ({ text: e.text, context: e.context }))

  await $.session.measure({
    context: { percent: 18, tokens: 184_000, window: 1_000_000 },
    rateLimits: [],
    changed: ['context'],
  })
  expect(toasts.at(-1)).toBe(
    '◧ context 92% — at the next task boundary, prefer /clear and a short handoff; /compact only to continue this task',
  )
  const submitted = await $.prompt.submit({ text: 'next', wait: false, origin: { kind: 'composer' } })
  expect(submitted.context?.join('')).toContain('92% full')
})

test('config.set toggles headroom-hud visibility live and invalidates ui.render', async ($, on) => {
  const invalidated: string[] = []
  on('ui.invalidate', (_, e) => {
    invalidated.push(e.event)
    return { value: undefined }
  })
  on('config.set', (_, e) => ({ value: e.value }))

  const base = { key: 'headroom-hud.showCost', provider: { plugin: 'headroom-hud', tier: 'user' }, origin: { kind: 'composer' } } as const
  const res = await $.config.set({ ...base, previous: true, value: false })
  expect(res.value).toBe(false)
  expect(invalidated).toContain('ui.render')
  // restore default for subsequent tests in the same module instance
  await $.config.set({ ...base, previous: false, value: true })
})
