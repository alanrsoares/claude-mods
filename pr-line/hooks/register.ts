import type { EngineInterface, Register, Timer } from 'claude-code'

import { ARGV, TOUCHES_PR, line, parsePr } from './lib'

const POLL_MS = 60_000

/** The drawn row; undefined with no open PR, no `gh`, or no auth. */
let row: string | undefined
/** The open PR's branch, what `/copy-branch` copies. */
let branch: string | undefined
let timer: Timer | undefined
let busy = false

const refresh = async ($: EngineInterface) => {
  if (busy) return
  busy = true
  try {
    const r = await $.process.run(ARGV, { timeoutMs: 15_000 }).catch(() => undefined)
    const pr = r?.exitCode === 0 ? parsePr(r.stdout) : null
    branch = pr?.branch
    const next = pr ? line(pr) : undefined
    if (next !== row) {
      row = next
      $.ui.invalidate('ui.render')
    }
  } finally {
    busy = false
  }
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    // `/clear` starts the session again: one timer at a time
    timer?.cancel()
    timer = $.clock.every(POLL_MS, () => void refresh($))
    void refresh($)
    // the status line takes no Button, so copying is a command
    await $.command.register({ name: 'copy-branch', description: "Copy the open PR's branch name" })
    return next(e)
  })

  on('command.run', { command: 'copy-branch' }, async $ => {
    if (!branch) return { text: 'No open PR on this branch.', isTextDisplayOnly: true }
    const r = await $.ui.copy({ text: branch })
    return { text: r.isCopied ? `Copied ${branch}` : `Could not copy ${branch}: ${r.reason}`, isTextDisplayOnly: true }
  })

  on('tool.call', { tool: 'Bash' }, async ($, e, next) => {
    const out = await next(e)
    if (TOUCHES_PR.test(e.command)) void refresh($)
    return out
  }).catch((_$, e, next) => next(e))

  // a row under the status command's own output; the built-in footer already shows the PR number
  on('ui.render', { component: 'StatusLine' }, ($, e, next) => {
    if (row === undefined || e.props.maxRows < 1) return next(e)
    const text = e.props.text
    return next({ ...e, props: { ...e.props, text: text ? `${text}\n${row}` : row } })
  })
}
