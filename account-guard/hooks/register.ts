import type { Register } from 'claude-code'

import { check, parseRules } from './lib'

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const home = await $.env.get('HOME')
    const rules = home
      ? await $.fs
          .read(`${home}/.claude/accounts.json`)
          .then(parseRules)
          .catch(() => undefined)
      : undefined
    if (home && rules) {
      const r = check(e.cwd, rules, home, await $.env.get('CLAUDE_CONFIG_DIR'))
      $.ui.status(r.text)
      if (r.warn) $.ui.toast(r.warn)
    }
    return next(e)
  })
}
