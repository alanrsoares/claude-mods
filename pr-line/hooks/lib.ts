/** What the line shows for the current branch's open PR. The built-in footer already shows its number. */
export type Pr = {
  branch: string
  /** The PR's GitHub page, which the branch links to; empty when GitHub sent no https URL. */
  url: string
  isDraft: boolean
  /** Review threads not resolved yet. */
  threads: number
  approvals: number
  decision: 'APPROVED' | 'CHANGES_REQUESTED' | 'REVIEW_REQUIRED' | null
  checks: { failing: number; pending: number; total: number }
  /** GitHub's mergeStateStatus: BEHIND, DIRTY (conflicts), CLEAN, BLOCKED, UNSTABLE, … */
  merge: string
}

// shortcut: first 100 threads and checks, 20 reviews; page if a PR ever has more
export const QUERY = `query($owner:String!,$name:String!,$branch:String!){repository(owner:$owner,name:$name){pullRequests(headRefName:$branch,states:OPEN,first:1){nodes{
isDraft reviewDecision mergeStateStatus headRefName url
reviewThreads(first:100){nodes{isResolved}}
latestOpinionatedReviews(first:20){nodes{state}}
commits(last:1){nodes{commit{statusCheckRollup{contexts(first:100){nodes{... on CheckRun{status conclusion} ... on StatusContext{state}}}}}}}}}}}`

/** `gh api graphql` argv; gh fills `{owner}`, `{repo}` and `{branch}` from the working copy. */
export const ARGV = [
  'gh', 'api', 'graphql',
  '-F', 'owner={owner}', '-F', 'name={repo}', '-F', 'branch={branch}',
  '-f', `query=${QUERY}`,
] as const

const FAILED = new Set(['FAILURE', 'ERROR', 'TIMED_OUT', 'CANCELLED', 'ACTION_REQUIRED', 'STARTUP_FAILURE'])
const PENDING = new Set(['PENDING', 'EXPECTED'])
// no space or control character, so the URL cannot end the OSC 8 sequence early
const HTTPS = /^https:\/\/[^\s\x00-\x1f\x7f]+$/
const DECISIONS = new Set(['APPROVED', 'CHANGES_REQUESTED', 'REVIEW_REQUIRED'])

type Node = Record<string, unknown>
const at = (value: unknown, ...path: string[]) =>
  path.reduce<unknown>((o, k) => (typeof o === 'object' && o !== null ? (o as Node)[k] : undefined), value)
const nodes = (o: unknown): Node[] => {
  const n = at(o, 'nodes')
  return Array.isArray(n) ? n.filter((x): x is Node => typeof x === 'object' && x !== null) : []
}

/** The GraphQL reply as a Pr; null when there is no open PR or the reply is not that shape. */
export const parsePr = (text: string): Pr | null => {
  let json: unknown
  try {
    json = JSON.parse(text)
  } catch {
    return null
  }
  const pr = nodes(at(json, 'data', 'repository', 'pullRequests'))[0]
  if (!pr || typeof pr.headRefName !== 'string') return null
  const contexts = nodes(at(nodes(pr.commits)[0], 'commit', 'statusCheckRollup', 'contexts'))
  // a CheckRun has status and conclusion; a StatusContext has state alone
  const outcome = (c: Node) => String(c.conclusion ?? c.state ?? '')
  const isPending = (c: Node) => (c.status !== undefined ? c.status !== 'COMPLETED' : PENDING.has(String(c.state)))
  return {
    branch: pr.headRefName,
    url: typeof pr.url === 'string' && HTTPS.test(pr.url) ? pr.url : '',
    isDraft: pr.isDraft === true,
    threads: nodes(pr.reviewThreads).filter(t => t.isResolved === false).length,
    approvals: nodes(pr.latestOpinionatedReviews).filter(r => r.state === 'APPROVED').length,
    decision: DECISIONS.has(String(pr.reviewDecision)) ? (pr.reviewDecision as Pr['decision']) : null,
    checks: {
      failing: contexts.filter(c => !isPending(c) && FAILED.has(outcome(c))).length,
      pending: contexts.filter(isPending).length,
      total: contexts.length,
    },
    merge: typeof pr.mergeStateStatus === 'string' ? pr.mergeStateStatus : 'UNKNOWN',
  }
}

const sgr = (code: number, s: string) => `\x1b[${code}m${s}\x1b[39m`
const red = (s: string) => sgr(31, s)
const green = (s: string) => sgr(32, s)
const yellow = (s: string) => sgr(33, s)
/** An OSC 8 hyperlink: the terminal opens `href` on click. */
const link = (href: string, s: string) => (href ? `\x1b]8;;${href}\x1b\\${s}\x1b]8;;\x1b\\` : s)

const review = ({ decision, approvals }: Pr) =>
  decision === 'APPROVED'
    ? green(`✓ approved${approvals > 1 ? ` ×${approvals}` : ''}`)
    : decision === 'CHANGES_REQUESTED'
      ? red('✗ changes requested')
      : decision === 'REVIEW_REQUIRED'
        ? yellow(`○ review required${approvals ? ` (${approvals} ✓)` : ''}`)
        : approvals
          ? green(`✓ ${approvals} approval${approvals > 1 ? 's' : ''}`)
          : '○ no review'

const ci = ({ failing, pending, total }: Pr['checks']) =>
  total === 0
    ? undefined
    : failing
      ? red(`CI ✗ ${failing}/${total}`)
      : pending
        ? yellow(`CI ⋯ ${pending}/${total}`)
        : green('CI ✓')

const MERGE: Record<string, string> = { DIRTY: red('conflicts'), BEHIND: yellow('behind base') }

/** The row: what needs attention first, the branch last, so a narrow footer cuts the branch. */
export const line = (pr: Pr) =>
  [
    pr.isDraft && 'draft',
    pr.threads ? yellow(`${pr.threads} open thread${pr.threads > 1 ? 's' : ''}`) : '0 threads',
    review(pr),
    ci(pr.checks),
    MERGE[pr.merge],
    link(pr.url, `⎇ ${pr.branch}`),
  ]
    .filter(Boolean)
    .join(' · ')

/** A Bash command that may change the PR or the branch: refresh right after it. */
export const TOUCHES_PR = /\bgit\s+(push|checkout|switch)\b|\bgh\s+pr\b|\bgh\s+api\b.*\b(pulls|graphql)\b/
