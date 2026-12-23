import { atom, read, update } from 'claude-code'
import type { Register } from 'claude-code'

import { checksFirst, isCheck, rules } from './rules'

const dirty = atom({ plugin: 'verify-gate', key: 'dirty' } as const, null)
const fresh = atom({ plugin: 'verify-gate', key: 'fresh' } as const, false)

const commandOf = (input: unknown): string => {
  const command = (input as { command?: unknown } | null)?.command
  return typeof command === 'string' ? command : ''
}

// A command sent to the background has not finished, so it has no exit code yet.
const isBackground = (result: unknown) => (result as { backgroundTaskId?: unknown } | null | undefined)?.backgroundTaskId !== undefined

export const register: Register = (on, options) => {
  const r = rules(options)
  const hint = r.bad.length ? ` Fix the invalid verify-gate pattern in /config: ${r.bad.join(', ')}.` : ''

  // Count an edit only once it lands: a denied or failed edit changed nothing.
  on('tool.call', async ($, e, next) => {
    const out = await next(e)
    if (out.deny !== undefined || out.isError) return out
    const path = e.tool === 'Edit' || e.tool === 'Write' ? e.file_path : e.tool === 'NotebookEdit' ? e.notebook_path : null
    if (path !== null && r.watch.test(path)) {
      await update($, dirty, () => path)
      await update($, fresh, () => true)
    } else if (e.tool === 'Bash' && isCheck(e.command, r) && !isBackground(out.result)) await update($, dirty, () => null)
    return out
  }).catch((_$, e, next) => next(e))

  on('tool.check', { tool: 'Bash' }, async ($, e, next) => {
    // Judge after `next`, so a deny from a rule or another mod stands.
    const under = await next(e)
    const command = commandOf(e.input)
    if (under.decision === 'deny' || !r.ship.test(command) || checksFirst(command, r)) return under
    const path = await read($, dirty)
    return path === null
      ? under
      : { decision: 'ask', reason: `${path} changed after the last passing check. Run the check first.${hint}` }
  }).catch(async (_$, e, next) => {
    const under = await next(e)
    return under.decision === 'deny' ? under : { decision: 'ask', reason: 'verify-gate failed. Confirm this command.' }
  })

  on('turn.complete', async ($, e, next) => {
    const done = await next(e)
    if (e.agentId !== undefined || e.reason !== 'answer' || !(await read($, fresh))) return done
    await update($, fresh, () => false)
    const path = await read($, dirty)
    return path === null ? done : { ...done, text: `${done.text}\n\n⚠ Code changed (${path}) and no check passed since.` }
  }).catch((_$, e, next) => next(e))
}
