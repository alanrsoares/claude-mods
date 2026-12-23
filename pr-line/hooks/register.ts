import type { EngineInterface, Register, Timer } from 'claude-code'

import { ARGV, TOUCHES_PR, line, parsePr } from './lib'

const POLL_MS = 60_000

/** The drawn row; undefined with no open PR, no `gh`, or no auth. */
let row: string | undefined
/** The open PR's branch, what `/copy-branch` copies. */
let branch: string | undefined
let timer: Timer | undefined
let busy = false
/** A refresh was asked for while one ran, so its answer may be from before a push. */
let isStale = false

const refresh = async ($: EngineInterface) => {
  if (busy) {
    isStale = true
    return
  }
  busy = true
  isStale = false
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
    if (isStale) void refresh($)
  }
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    // `/clear` starts the session again: one timer at a time
    timer?.cancel()
    timer = $.clock.every(POLL_MS, () => void refresh($))
    void refresh($)
    // the status line takes no Button, so copying is a command
    await $.command.register({ name: 'copy-branch', description: "Copy the open PR's branch name", immediate: true })
    return next(e)
  })

  on('command.run', { command: 'copy-branch' }, async $ => {
    const name = branch // a refresh during the copy may change it
    if (!name) return { text: 'No open PR on this branch.', isTextDisplayOnly: true }
    const r = await $.ui.copy({ text: name })
    return { text: r.isCopied ? `Copied ${name}` : `Could not copy ${name}: ${r.reason}`, isTextDisplayOnly: true }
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
