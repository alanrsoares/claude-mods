# pr-line

Adds a row under the status line for the current branch's open pull request. The built-in footer already shows `PR #N`, so this row leaves the number out and shows the rest:

```
1 open thread · ○ review required (1 ✓) · CI ✗ 1/4 · behind base · ⎇ feat/x
```

- **Threads**: unresolved review threads, yellow when there are any.
- **Review**: GitHub's review decision (`✓ approved`, `✗ changes requested`, `○ review required`), or the approval count when the repo requires none.
- **CI**: `✓` when all checks pass, `⋯ n/total` while some run, `✗ n/total` when some fail. Left out when the PR has no checks.
- **Merge state**: `conflicts` or `behind base`, when GitHub reports one.
- **Branch**: last, so a narrow footer cuts it first. A click opens the PR on GitHub, in a terminal that supports OSC 8 links.

The row keeps your `statusLine` command's output above it. It shows nothing when the branch has no open PR, or when `gh` is missing or not signed in.

## Copy the branch

`/copy-branch` copies the open PR's full branch name. The status line takes no buttons, so a click on the branch cannot copy it.

## Refresh

One `gh api graphql` call every 60 s, and right after a Bash command that runs `git push`, `git checkout`, `git switch`, `gh pr` or `gh api` on pulls or graphql.

## Requirements

- [`gh`](https://cli.github.com), signed in.
- Terminal surface: the engine raises the status line site there only.

## Install

```
/plugin marketplace add alanrsoares/claude-mods
/plugin install pr-line@alan-mods
```
