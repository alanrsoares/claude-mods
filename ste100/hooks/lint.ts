export const MAX_WORDS = 25
export const MAX_SENTENCES = 6

export type Report = { long: string[]; passive: number; dense: number }

// Code and quotes are exempt from STE100: a span with spaces counts as one word, `x`.
// Paths and URLs are one word already, so they stay as written for the block quote.
// Table pipes and bold markers would join sentences, so split on or drop them too.
// A fence closes only on its own character, at least as long as it opened; an open one runs to the end.
const FENCE = /^ {0,3}(?<fence>(?<c>[`~])\k<c>{2,})[^\n]*\n[\s\S]*?(?:^ {0,3}\k<fence>\k<c>*[ \t]*$|(?![\s\S]))/gm
const HEADING = /^[ \t]*#/
const BLOCK_START = /^[ \t]*(?:[#>|]|[-*+][ \t]|\d+\.[ \t])/
// In Markdown one newline inside a paragraph is a space.
const joinSoftBreaks = (text: string) =>
  text
    .split('\n')
    .reduce<string[]>((out, l) => {
      const last = out.at(-1)
      if (last?.trim() && l.trim() && !BLOCK_START.test(l) && !HEADING.test(last)) out[out.length - 1] = `${last} ${l.trim()}`
      else out.push(l)
      return out
    }, [])
    .join('\n')

const stripExempt = (text: string) =>
  joinSoftBreaks(text.replace(FENCE, '\n'))
    .replace(/`[^`]*`/g, m => (/\s/.test(m) ? 'x' : m))
    .replace(/"[^"\n]*"/g, 'x')
    // a bold label is not part of the sentence after it
    .replace(/(\*\*|__)([^*_\n]+)(?::\1|\1:)/g, '$2:\n')
    .replace(/\*\*|__/g, '')
    .replace(/\|/g, '\n')
    .replace(/^[ \t]*(?:#+|[-*+>]|\d+\.)[ \t]*/gm, '')

const PASSIVE = /\b(is|are|was|were|be|been|being)\s+(\w+ed|\w+en|done|made|run|set|shown|built)\b/i

export const lint = (answer: string): Report => {
  const paragraphs = stripExempt(answer).split(/\n{2,}/)
  const report: Report = { long: [], passive: 0, dense: 0 }

  for (const p of paragraphs) {
    const sentences = p.split(/(?<=[.!?])\s+|\n+/).filter(s => /\w/.test(s))
    if (sentences.length > MAX_SENTENCES) report.dense += 1
    for (const s of sentences) {
      if (s.trim().split(/\s+/).length > MAX_WORDS) report.long.push(s.trim())
      if (PASSIVE.test(s)) report.passive += 1
    }
  }
  return report
}

export const summary = (r: Report) => {
  const found = [
    r.long.length && `${r.long.length} long`,
    r.passive && `${r.passive} passive`,
    r.dense && `${r.dense} dense`,
  ].filter(Boolean)
  return found.length ? `STE ⚠ ${found.join(' · ')}` : 'STE ✓'
}

// Only long sentences block: STE100 allows passive voice in descriptions.
export const blockReason = (r: Report): string | undefined =>
  r.long.length === 0
    ? undefined
    : [
        `STE100: ${r.long.length} sentence(s) have more than ${MAX_WORDS} words. Send the answer again with each one split or cut:`,
        'In the quotes, x stands for code or quoted text, and bold markers are removed.',
        ...r.long.map(s => `- ${s}`),
      ].join('\n')
