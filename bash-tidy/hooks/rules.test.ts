import { expect, test } from 'claude-code/testing'

import { redirectFor, stripCd } from './rules'

test('stripCd drops a cd to the cwd, chained or quoted', () => {
  expect(stripCd('cd /r && ls', '/r')).toBe('ls')
  expect(stripCd('cd "/r"; cd /r/ && ls', '/r')).toBe('ls')
  expect(stripCd("cd '/r$X' && ls", '/r$X')).toBe('ls')
})

test('stripCd keeps a cd the shell would expand or unquote', () => {
  for (const [command, cwd] of [
    ['cd /other && ls', '/r'],
    ['cd "/r$X" && ls', '/r$X'],
    ['cd /r* && ls', '/r*'],
    ['cd /tmp/a"b" && pwd', '/tmp/a"b"'],
  ] as const)
    expect(stripCd(command, cwd)).toBe(command)
})

test('redirectFor names the tool for a lone command', () => {
  for (const [command, tool] of [
    ['cat a.ts', 'Read'],
    ["cat 'my file.ts'", 'Read'],
    ["grep -E 'a|b' a.ts", 'Grep'],
    ["sed -i 's/foo$/bar/' a.ts", 'Edit'],
    ["sed -E -i 's/a/b/' a.ts", 'Edit'],
    ["sed -iE 's/a/b/' a.ts", 'Edit'],
    ["sed --in-place 's/a/b/' a.ts", 'Edit'],
  ] as const)
    expect(redirectFor(command)?.tool).toBe(tool)
})

test('redirectFor leaves pipes, expansions and other commands', () => {
  for (const command of ['cat a.ts | head', 'grep "$X" a.ts', 'cat a.ts > b.ts', "sed -n '1,5p' a.ts", 'ls'])
    expect(redirectFor(command)).toBeUndefined()
})
