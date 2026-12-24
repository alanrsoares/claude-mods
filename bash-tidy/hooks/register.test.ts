import { expect, test } from 'claude-code/testing'

type On = (...a: any[]) => unknown
const engine = (on: On, decision: 'allow' | 'deny', tools: string[]) => {
  on('tool.check', () => ({ decision }))
  on('tool.list', () => ({ value: tools.map(name => ({ name, description: '', mcp: false })) }))
}
const check = async ($: any, command: string) => (await $.tool.check({ tool: 'Bash', input: { command } })).decision

test('denies a lone command that a listed tool can do, and names the tool', async ($, on) => {
  engine(on, 'allow', ['Read', 'Edit'])
  expect(await $.tool.check({ tool: 'Bash', input: { command: 'cat a.ts' } })).toEqual({
    decision: 'deny',
    reason: 'Use the Read tool instead of cat.',
  })
  expect(await check($, 'ls')).toBe('allow')
})

test('does not send the model to a tool the session lacks', async ($, on) => {
  engine(on, 'allow', ['Read', 'Edit'])
  expect(await check($, 'grep x a.ts')).toBe('allow')
})

test('a deny beneath stands', async ($, on) => {
  engine(on, 'deny', ['Read'])
  expect(await check($, 'cat .env')).toBe('deny')
})
