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
