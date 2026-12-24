import type { Register } from 'claude-code'

import { redirectFor, stripCd } from './rules'

export const register: Register = on => {
  on('tool.call', { tool: 'Bash' }, async ($, e, next) => {
    const command = stripCd(e.command, await $.session.cwd())
    return next(command === e.command ? e : { ...e, command })
  }).catch((_$, e, next) => next(e))

  on('tool.check', { tool: 'Bash' }, async ($, e, next) => {
    // Judge after `next`, so a deny from a rule or another mod stands.
    const under = await next(e)
    const command = (e.input as { command?: unknown } | null)?.command
    const hit = typeof command === 'string' ? redirectFor(command) : undefined
    if (!hit || under.decision === 'deny') return under
    // Deny, not ask: the reason is for the model, and an ask would stop the person instead.
    // Some builds have no Grep tool: do not send the model to a tool it cannot call.
    return (await $.tool.list()).some(t => t.name === hit.tool) ? { decision: 'deny', reason: hit.reason } : under
  }).catch((_$, e, next) => next(e))
}
