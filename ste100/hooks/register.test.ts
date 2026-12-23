import { expect, test } from 'claude-code/testing'

import { lint } from './lint'

type On = (...a: any[]) => unknown
const LONG = 'This sentence has far too many words in it because it keeps going on and on about the same thing without any stop at all for the reader.'
const SHORT = 'The fix is in. Tests pass.'

const engine = (on: On) => {
  on('classic.Stop', () => ({}))
}
const ste = ($: any, args: string) => $.command.run({ command: 'ste', args })
const spawn = ($: any, prompt: string) => $.agent.spawn({ prompt })
const stop = ($: any, last: string, active = false) =>
  $.classic.Stop({ stop_hook_active: active, last_assistant_message: last })

test('lint flags a sentence over 25 words', () => {
  expect(lint(LONG).long).toEqual([LONG])
  expect(lint(SHORT).long).toEqual([])
})

test('lint splits table cells and bold labels', () => {
  const row = '| `x` note | Added an STE line to each subagent prompt | **Lost.** I think subagents do not get the SessionStart context, so their text is not in STE now. |'
  expect(lint(row).long).toEqual([])
})

test('lint exempts code, paths and quotes', () => {
  const words = Array.from({ length: 30 }, (_, i) => `w${i}`).join(' ')
  expect(lint(`Run \`${words}\` now.`).long).toEqual([])
  expect(lint(`Run this:\n\n\`\`\`\n${words}.\n\`\`\``).long).toEqual([])
  expect(lint(`It said "${words}" twice.`).long).toEqual([])
})

test('lint quotes paths and one-word code as written', () => {
  const s = `Edit \`src/a.ts\` and the file at src/a/b.ts and https://x.io/y so that this sentence goes on and on past the limit of twenty five words for one sentence in a reply.`
  expect(lint(s).long).toEqual([s])
})

const words = (n: number) => Array.from({ length: n }, (_, i) => `w${i}`).join(' ')

test('lint counts through a colon and a soft break', () => {
  expect(lint(`${words(15)}: ${words(15)}.`).long).toHaveLength(1)
  expect(lint(`${words(15)}\n${words(15)}.`).long).toHaveLength(1)
  expect(lint(`**Note:** ${words(25)}.`).long).toEqual([])
  expect(lint(`# ${words(15)}\n${words(15)}.`).long).toEqual([])
  expect(lint(`- ${words(15)}\n- ${words(15)}`).long).toEqual([])
})

test('lint exempts tilde, long and unclosed fences', () => {
  expect(lint(`~~~\n${words(30)}\n~~~`).long).toEqual([])
  expect(lint(`\`\`\`\`\n\`\`\`\n${words(30)}\n\`\`\`\n${words(30)}\n\`\`\`\``).long).toEqual([])
  expect(lint(`\`\`\`\n${words(30)}`).long).toEqual([])
  expect(lint(`~~~\nx\n~~~\n${words(30)}.`).long).toHaveLength(1)
})

test('lint keeps a list apart from the paragraph before it', () => {
  expect(lint('A. B. C. D.\n\n- E. F. G. H.').dense).toBe(0)
})

test('lint stays fast on a long token', () => {
  const t = performance.now()
  lint('a'.repeat(50_000))
  expect(performance.now() - t).toBeLessThan(100)
})

test('blocks a long answer once and quotes the long sentence', async ($, on) => {
  engine(on)
  const out = await stop($, `${SHORT} ${LONG}`)
  expect(out.block).toContain(LONG)
  expect((await stop($, LONG, true)).block).toBeUndefined()
})

test('lets a short answer stop', async ($, on) => {
  engine(on)
  expect((await stop($, SHORT)).block).toBeUndefined()
})

test('/ste off turns the gate off', async ($, on) => {
  engine(on)
  await ste($, 'off')
  expect((await stop($, LONG)).block).toBeUndefined()
})

test('prepends the STE note to a subagent prompt', async ($, on) => {
  let prompt = ''
  on('agent.spawn', (_: unknown, e: { prompt: string }) => ((prompt = e.prompt), { model: 'm', agentId: 'a1' }))
  await spawn($, 'find x')
  expect(prompt).toMatch(/^Write your answer in ASD-STE100/)
  expect(prompt).toMatch(/find x$/)
})
