import { expect, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

const REPLY = JSON.stringify({
  data: { repository: { pullRequests: { nodes: [{ headRefName: 'feat/x', mergeStateStatus: 'CLEAN', reviewThreads: { nodes: [{ isResolved: false }] } }] } } },
})

// the test runtime has timers; the mod's typings leave them out
declare const setTimeout: (fn: () => void, ms: number) => unknown

let drawn: string | null | undefined
let copied: string[] = []

const start = async ($: Parameters<TestBody>[0], on: Parameters<TestBody>[1], exitCode = 0) => {
  const runs: string[][] = []
  drawn = undefined
  copied = []
  // what the mod hands the engine to draw: the test's hook sits beneath the mod's
  on('ui.render', { component: 'StatusLine' }, (_, e, next) => ((drawn = e.props.text), next(e)))
  on('process.run', (_, e) => {
    runs.push([...e.argv])
    return { value: { exitCode, stdout: exitCode ? '' : REPLY, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  on('clock.every', () => new Promise(() => {}))
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  on('ui.copy', (_, e) => (copied.push(e.text), { value: { isCopied: true } }))
  on('session.start', (_, e) => e)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  return runs
}

const status = async ($: Parameters<TestBody>[0], text: string | null) => {
  await $.ui.render({ component: 'StatusLine', props: { text, isManaged: false, isWorking: false, maxRows: 5, columns: 120 } } as never)
  return drawn ?? ''
}

const copyBranch = ($: Parameters<TestBody>[0]) =>
  $.command.run({ command: 'copy-branch', args: '', origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 120 } })

test('the PR row goes under the status command output', async ($, on) => {
  const runs = await start($, on)
  expect(runs[0]?.slice(0, 3)).toEqual(['gh', 'api', 'graphql'])
  const [own, row] = (await status($, 'my status')).split('\n')
  expect(own).toBe('my status')
  expect(row?.replace(/\x1b\[\d+m/g, '')).toBe('1 open thread · ○ no review · ⎇ feat/x')
})

test('no row when gh fails', async ($, on) => {
  await start($, on, 1)
  expect(await status($, 'my status')).not.toContain('feat/x')
})

test('/copy-branch copies the open PR branch', async ($, on) => {
  await start($, on)
  expect((await copyBranch($)).text).toBe('Copied feat/x')
  expect(copied).toEqual(['feat/x'])
})

test('/copy-branch copies nothing with no open PR', async ($, on) => {
  await start($, on, 1)
  expect((await copyBranch($)).text).toBe('No open PR on this branch.')
  expect(copied).toEqual([])
})

test('a refresh asked for during a refresh runs once more after it', async ($, on) => {
  const runs: ((branch: string) => void)[] = []
  on('process.run', () => new Promise(done => {
    runs.push(name => done({ value: { exitCode: 0, stdout: REPLY.replace('feat/x', name), stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))
  }))
  on('clock.every', () => new Promise(() => {}))
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  on('session.start', (_, e) => e)
  on('tool.call', () => ({ result: {} as never }))
  on('ui.copy', (_, e) => ({ value: { isCopied: true, text: e.text } as never }))
  const settle = () => new Promise<void>(r => setTimeout(r, 20))
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: 'Bash', command: 'git push' })
  await $.tool.call({ tool: 'Bash', command: 'gh pr create' })
  await settle()
  expect(runs).toHaveLength(1)
  runs[0]!('feat/old')
  await settle()
  expect(runs).toHaveLength(2)
  runs[1]!('feat/new')
  await settle()
  expect(runs).toHaveLength(2)
  expect((await copyBranch($)).text).toBe('Copied feat/new')
})

test('/copy-branch names the branch it copied when a refresh lands during the copy', async ($, on) => {
  let reply = 'feat/x'
  on('process.run', () => ({ value: { exitCode: 0, stdout: REPLY.replace('feat/x', reply), stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))
  on('clock.every', () => new Promise(() => {}))
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  on('session.start', (_, e) => e)
  on('tool.call', () => ({ result: {} as never }))
  const settle = () => new Promise<void>(r => setTimeout(r, 20))
  on('ui.copy', async () => {
    reply = 'feat/y'
    await $.tool.call({ tool: 'Bash', command: 'git switch feat/y' })
    await settle()
    return { value: { isCopied: true } }
  })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await settle()
  expect((await copyBranch($)).text).toBe('Copied feat/x')
})
