const unquote = (s: string) => s.replace(/^(["'])(.*)\1$/, '$2')
const trim = (s: string) => (s.length > 1 ? s.replace(/\/+$/, '') : s)

const LEADING_CD = /^\s*cd\s+("[^"]+"|'[^']+'|[^\s;&|"']+)\s*(?:&&|;)\s*/
// Outside single quotes the shell may expand these, so the word is not the path as written.
const isLiteral = (word: string) => word.startsWith("'") || !/[$`*?[~\\]/.test(word)

/** Removes leading `cd <cwd> &&` chains that point at the directory already in force. */
export const stripCd = (command: string, cwd: string) => {
  let out = command
  for (;;) {
    const m = LEADING_CD.exec(out)
    const word = m?.[1] ?? ''
    if (!m || !isLiteral(word) || trim(unquote(word)) !== trim(cwd)) return out
    out = out.slice(m[0].length)
  }
}

// Quoted text with nothing to expand cannot pipe, chain or redirect, so it counts as one plain word.
const QUOTED = /'[^']*'|"[^"$`]*"/g
// A lone `cat file`, `grep pat file` or `sed -i ...`: no pipe, chain, redirect or substitution.
const LONE = /^[^|&;<>`$()\n]+$/
const REDIRECTS = [
  { re: /^\s*cat\s+\S/, tool: 'Read', instead: 'cat' },
  { re: /^\s*(?:e|f)?grep\s+\S/, tool: 'Grep', instead: 'grep' },
  { re: /^\s*sed\s+(?:-[a-zA-Z]+\s+|--[a-z-]+\s+)*(?:-[a-zA-Z]*i|--in-place)/, tool: 'Edit', instead: 'sed -i' },
]

/** The built-in tool that does a lone command's job, and why to use it. */
export const redirectFor = (command: string) => {
  const plain = command.replace(QUOTED, "''")
  const hit = LONE.test(plain) ? REDIRECTS.find(({ re }) => re.test(plain)) : undefined
  return hit && { tool: hit.tool, reason: `Use the ${hit.tool} tool instead of ${hit.instead}.` }
}
