import { expect, test } from 'claude-code/testing'

import { line, parsePr, TOUCHES_PR } from './lib'

const plain = (s: string) => s.replace(/\x1b\[\d+m/g, '')
const reply = (pr: object | undefined) => JSON.stringify({ data: { repository: { pullRequests: { nodes: pr ? [pr] : [] } } } })
const PR = {
  isDraft: false,
  reviewDecision: 'REVIEW_REQUIRED',
  mergeStateStatus: 'BEHIND',
  headRefName: 'feat/x',
  reviewThreads: { nodes: [{ isResolved: false }, { isResolved: true }, { isResolved: false }] },
  latestOpinionatedReviews: { nodes: [{ state: 'APPROVED' }, { state: 'COMMENTED' }] },
  commits: {
    nodes: [{ commit: { statusCheckRollup: { contexts: { nodes: [
      { status: 'COMPLETED', conclusion: 'SUCCESS' },
      { status: 'COMPLETED', conclusion: 'FAILURE' },
      { status: 'IN_PROGRESS', conclusion: null },
      { state: 'PENDING' },
    ] } } } }],
  },
}

test('parsePr counts open threads, approvals and checks', async () => {
  expect(parsePr(reply(PR))).toEqual({
    branch: 'feat/x',
    isDraft: false,
    threads: 2,
    approvals: 1,
    decision: 'REVIEW_REQUIRED',
    checks: { failing: 1, pending: 2, total: 4 },
    merge: 'BEHIND',
  })
})

test('parsePr is null with no open PR or an unknown reply', async () => {
  expect(parsePr(reply(undefined))).toBeNull()
  expect(parsePr('not json')).toBeNull()
  expect(parsePr(JSON.stringify({ errors: [{ message: 'x' }] }))).toBeNull()
})

test('a PR with no checks or rollup still parses', async () => {
  expect(parsePr(reply({ ...PR, commits: { nodes: [{ commit: { statusCheckRollup: null } }] } }))?.checks).toEqual({
    failing: 0,
    pending: 0,
    total: 0,
  })
})

test('the line leads with what needs attention and ends with the branch', async () => {
  expect(plain(line(parsePr(reply(PR))!))).toBe('2 open threads · ○ review required (1 ✓) · CI ✗ 1/4 · behind base · ⎇ feat/x')
  const clean = parsePr(reply({ ...PR, reviewDecision: 'APPROVED', mergeStateStatus: 'CLEAN', reviewThreads: { nodes: [] }, commits: { nodes: [] } }))!
  expect(plain(line(clean))).toBe('0 threads · ✓ approved · ⎇ feat/x')
  expect(plain(line({ ...clean, isDraft: true, decision: null, approvals: 0, merge: 'DIRTY' }))).toBe('draft · 0 threads · ○ no review · conflicts · ⎇ feat/x')
})

test('TOUCHES_PR matches commands that change the PR or the branch', async () => {
  for (const c of ['git push -u origin x', 'git switch main', 'gh pr create --fill', 'gh api graphql -f query=x'])
    expect(TOUCHES_PR.test(c)).toBe(true)
  for (const c of ['git status', 'gh issue list']) expect(TOUCHES_PR.test(c)).toBe(false)
})
