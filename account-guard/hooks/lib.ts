/** `~/.claude/accounts.json`: account name → its config dir and the folder globs it owns. */
export type Rules = Record<string, { dir: string; globs: string[] }>

/** What the launcher links from `~/.claude` into each other account dir, so only the login differs. */
export const SHARED = ['settings.json', 'CLAUDE.md', 'plugins', 'skills', 'agents', 'commands', 'projects']

export const expand = (p: string, home: string) => (p === '~' ? home : p.startsWith('~/') ? home + p.slice(1) : p)

const trim = (p: string) => (p.length > 1 ? p.replace(/\/+$/, '') : p)

/** `**` spans folders, `*` and `?` stay inside one; `a/**` matches `a` too. */
export const globToRegExp = (glob: string) =>
  new RegExp(
    `^${glob.replace(/\/\*\*$|\*\*\/|\*\*|\*|\?|[.+^${}()|[\]\\]/g, m =>
      m === '/**' ? '(?:/.*)?' : m === '**/' ? '(?:.*/)?' : m === '**' ? '.*' : m === '*' ? '[^/]*' : m === '?' ? '[^/]' : `\\${m}`,
    )}$`,
  )

/** Keeps entries with a string `dir` and string `globs`; drops the rest. */
export const parseRules = (text: string): Rules => {
  const raw: unknown = JSON.parse(text)
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return {}
  return Object.fromEntries(
    Object.entries(raw).flatMap(([name, a]) =>
      // JSON.parse puts digit-only keys first, so their file order is lost
      !/^\d+$/.test(name) &&
      typeof a?.dir === 'string' && Array.isArray(a.globs) && a.globs.every((g: unknown) => typeof g === 'string')
        ? [[name, { dir: a.dir, globs: a.globs }]]
        : [],
    ),
  )
}

/** The first account, in file order, with a glob that matches `cwd`; its dir expanded. */
export const pick = (cwd: string, rules: Rules, home: string) => {
  const hit = Object.entries(rules).find(([, a]) => a.globs.some(g => globToRegExp(expand(g, home)).test(trim(cwd))))
  return hit && { account: hit[0], dir: trim(expand(hit[1].dir, home)) }
}

/** Status text for the running config dir, and a warning when `cwd` wants another account. */
export const check = (cwd: string, rules: Rules, home: string, configDir: string | undefined) => {
  const actual = trim(configDir ? expand(configDir, home) : `${home}/.claude`)
  const name =
    Object.entries(rules).find(([, a]) => trim(expand(a.dir, home)) === actual)?.[0] ??
    (actual === `${home}/.claude` ? 'default' : actual)
  const want = pick(cwd, rules, home)
  return want && want.dir !== actual
    ? {
        text: `⚠ account: ${name} (folder wants ${want.account})`,
        warn: `This folder wants the ${want.account} account (${want.dir}). Restart with claude-account.`,
      }
    : { text: `account: ${name}`, warn: undefined }
}
