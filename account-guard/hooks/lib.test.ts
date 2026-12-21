import { expect, test } from 'claude-code/testing'

import { check, globToRegExp, parseRules, pick } from './lib'

const HOME = '/Users/me'
const RULES = parseRules(
  JSON.stringify({
    work: { dir: '~/.claude-work', globs: ['~/dev/acme/**', '~/dev/*-acme'] },
    personal: { dir: '~/.claude', globs: ['~/dev/**'] },
    broken: { dir: 1, globs: ['~/**'] },
  }),
)

test('globs: ** spans folders, * stays in one, a/** matches a', () => {
  expect(globToRegExp('/a/**').test('/a')).toBe(true)
  expect(globToRegExp('/a/**').test('/a/b/c')).toBe(true)
  expect(globToRegExp('/a/**').test('/ab')).toBe(false)
  expect(globToRegExp('/a/*').test('/a/b/c')).toBe(false)
  expect(globToRegExp('/a/**/x').test('/a/x')).toBe(true)
  expect(globToRegExp('/a.b/?').test('/aXb/c')).toBe(false)
})

test('parseRules drops malformed entries', () => {
  expect(Object.keys(RULES)).toEqual(['work', 'personal'])
  expect(parseRules('[]')).toEqual({})
})

test('parseRules drops digit-only names, which JSON.parse moves ahead of the rest', () => {
  const rules = parseRules(JSON.stringify({ work: { dir: '~/w', globs: ['~/**'] }, 1: { dir: '~/1', globs: ['~/**'] } }))
  expect(pick('/Users/me/x', rules, HOME)?.account).toBe('work')
  expect(Object.keys(rules)).toEqual(['work'])
})

test('pick: first account in file order wins', () => {
  expect(pick('/Users/me/dev/acme/api/', RULES, HOME)).toEqual({ account: 'work', dir: '/Users/me/.claude-work' })
  expect(pick('/Users/me/dev/web-acme', RULES, HOME)?.account).toBe('work')
  expect(pick('/Users/me/dev/mine', RULES, HOME)).toEqual({ account: 'personal', dir: '/Users/me/.claude' })
  expect(pick('/tmp', RULES, HOME)).toBeUndefined()
})

test('check warns when the folder wants another account', () => {
  expect(check('/Users/me/dev/acme', RULES, HOME, undefined)).toEqual({
    text: '⚠ account: personal (folder wants work)',
    warn: 'This folder wants the work account (/Users/me/.claude-work). Restart with claude-account.',
  })
  expect(check('/Users/me/dev/acme', RULES, HOME, '~/.claude-work/')).toEqual({ text: 'account: work', warn: undefined })
  expect(check('/tmp', {}, HOME, undefined)).toEqual({ text: 'account: default', warn: undefined })
})
