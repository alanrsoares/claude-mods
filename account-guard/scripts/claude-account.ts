#!/usr/bin/env bun
// Starts `claude` with the CLAUDE_CONFIG_DIR that ~/.claude/accounts.json gives the current folder.
import { existsSync, mkdirSync, symlinkSync } from 'node:fs'
import { homedir } from 'node:os'

import { SHARED, parseRules, pick } from '../hooks/lib'

const home = homedir()
const base = `${home}/.claude`
const rules = await Bun.file(`${base}/accounts.json`)
  .text()
  .then(parseRules)
  .catch(() => ({}))
const env = { ...process.env }
// an explicit CLAUDE_CONFIG_DIR wins over the rules
const hit = env.CLAUDE_CONFIG_DIR ? undefined : pick(process.cwd(), rules, home)

// set to ~/.claude it would move the global config and keychain entry, so leave it unset there
if (hit && hit.dir !== base) {
  mkdirSync(hit.dir, { recursive: true })
  for (const name of SHARED) {
    if (!existsSync(`${base}/${name}`)) continue
    try {
      symlinkSync(`${base}/${name}`, `${hit.dir}/${name}`)
    } catch (e) {
      // the dir already holds it, or a concurrent launch just linked it
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e
    }
  }
  env.CLAUDE_CONFIG_DIR = hit.dir
}

const child = Bun.spawn(['claude', ...process.argv.slice(2)], { env, stdio: ['inherit', 'inherit', 'inherit'] })
// claude owns Ctrl-C; a signal sent to this wrapper alone goes on to claude
process.on('SIGINT', () => {})
for (const sig of ['SIGTERM', 'SIGHUP'] as const) process.on(sig, () => child.kill(sig))
process.exit(await child.exited)
