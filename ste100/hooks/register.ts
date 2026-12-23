import { atom, read, update } from 'claude-code'
import type { Register } from 'claude-code'

import { blockReason, lint, summary } from './lint'

// Subagents get no SessionStart context, so the main loop's STE rules never reach them.
const SUBAGENT_NOTE = 'Write your answer in ASD-STE100 Simplified Technical English: short active sentences, no dropped articles, code exempt.'

const isOn = atom({ plugin: 'ste100', key: 'isOn' } as const, true)

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'ste',
      description: 'STE100 mode: /ste on, /ste off, or /ste to show.',
      argumentHint: '[on|off]',
      immediate: true,
    })
    return next(e)
  })

  on('command.run', { command: 'ste' }, async ($, e) => {
    const arg = e.args.trim()
    if (arg === 'on' || arg === 'off') await update($, isOn, () => arg === 'on')
    return { text: `STE100 ${(await read($, isOn)) ? 'on' : 'off'}.` }
  })

  on('agent.spawn', async ($, e, next) =>
    (await read($, isOn)) ? next({ ...e, prompt: `${SUBAGENT_NOTE}\n\n${e.prompt}` }) : next(e),
  ).catch((_$, e, next) => next(e))

  // Block the stop once per turn (stop_hook_active) so the model rewrites the long sentences.
  on('classic.Stop', async ($, e, next) => {
    const done = await next(e)
    if (done.block !== undefined || e.stop_hook_active || !e.last_assistant_message || !(await read($, isOn))) return done
    const block = blockReason(lint(e.last_assistant_message))
    return block === undefined ? done : { ...done, block }
  }).catch((_$, e, next) => next(e))

  on('turn.complete', async ($, e, next) => {
    if (e.reason === 'answer' && e.agentId === undefined && (await read($, isOn))) {
      $.ui.status(summary(lint(e.answer)))
    }
    return next(e)
  })
}
