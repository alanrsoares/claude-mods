export type Rules = { watch: RegExp; check: RegExp; ship: RegExp; bad: string[] }

/** The option patterns. One that does not compile must not switch the gate off, so each fallback makes it ask. */
export const rules = (o: { watch?: unknown; check?: unknown; ship?: unknown }): Rules => {
  const bad: string[] = []
  const compile = (key: 'watch' | 'check' | 'ship', fallback: RegExp) => {
    try {
      return new RegExp(String(o[key] ?? ''))
    } catch {
      bad.push(key)
      return fallback
    }
  }
  return { watch: compile('watch', /(?:)/), check: compile('check', /(?!)/), ship: compile('ship', /(?:)/), bad }
}

// `2>&1` and `&>log` hold an `&` that hides no exit code.
const plain = (command: string) => command.replace(/\d*>&\d|&>>?/g, ' ')
const BACKGROUND = /(^|[^&])&([^&]|$)/

/** Whether a finished command's exit code is the check's own: alone, or in a `&&` chain. */
export const isCheck = (command: string, r: Rules): boolean => {
  const c = plain(command)
  return r.check.test(command) && !/[;|\n]/.test(c) && !BACKGROUND.test(c)
}

// `<check> && <ship>` verifies before it ships: the shell skips the ship when the check fails.
export const checksFirst = (command: string, r: Rules): boolean => {
  const c = r.check.exec(command)
  const s = r.ship.exec(command)
  if (!c || !s || c.index > s.index) return false
  const between = plain(command.slice(c.index + c[0].length, s.index))
  return /&&/.test(between) && !/;|\|\||\n/.test(between) && !BACKGROUND.test(between)
}
