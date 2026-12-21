#!/usr/bin/env bun
// Starts `claude` with the CLAUDE_CONFIG_DIR that ~/.claude/accounts.json gives the current folder.
import { existsSync, lstatSync, mkdirSync, symlinkSync } from 'node:fs'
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
    const to = `${hit.dir}/${name}`
    const taken = (() => {
      try {
        return lstatSync(to), true
      } catch {
        return false
      }
    })()
    if (existsSync(`${base}/${name}`) && !taken) symlinkSync(`${base}/${name}`, to)
  }
  env.CLAUDE_CONFIG_DIR = hit.dir
}

// claude owns Ctrl-C; this wrapper only waits for it
process.on('SIGINT', () => {})
const child = Bun.spawn(['claude', ...process.argv.slice(2)], { env, stdio: ['inherit', 'inherit', 'inherit'] })
process.exit(await child.exited)
