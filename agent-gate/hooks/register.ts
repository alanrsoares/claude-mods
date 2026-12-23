import type { Register } from 'claude-code'

const reason = 'Subagents need explicit permission every time: say what each would do first.'

export const register: Register = on => {
  // Judge after `next`, so a deny from a rule or another mod stands.
  on('tool.check', { tool: 'Agent' }, async (_$, e, next) => {
    const under = await next(e)
    return under.decision === 'deny' ? under : { decision: 'ask', reason }
  }).catch(() => ({ decision: 'ask', reason }))
}
