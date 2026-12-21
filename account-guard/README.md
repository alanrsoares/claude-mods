# account-guard

Picks the Claude account from the folder you start in, and shows which account a session runs under.

A mod cannot change the account of a running session: the sign-in is fixed when `claude` starts. So this plugin has two parts:

- **`scripts/claude-account.ts`**: a launcher. It matches the current folder against your rules, sets `CLAUDE_CONFIG_DIR` to that account's dir, then starts `claude` with your arguments.
- **The mod**: at session start it writes `account: <name>` in the status line. When the folder's rule wants another account, it writes `⚠ account: <name> (folder wants <other>)` and shows a toast.

## Rules

`~/.claude/accounts.json`. Each key is an account name with its config dir and folder globs. The first account in file order with a matching glob wins.

```json
{
  "work": { "dir": "~/.claude-work", "globs": ["~/dev/acme/**", "~/dev/*-acme"] },
  "personal": { "dir": "~/.claude", "globs": ["~/**"] }
}
```

- `**` spans folders, `*` and `?` stay inside one folder. `~/dev/acme/**` also matches `~/dev/acme`.
- A folder that no glob matches keeps the default dir, `~/.claude`.
- An entry without a string `dir` and a list of string `globs` is ignored.
- An account name made only of digits, such as `"1"`, is ignored. JSON puts those keys first, so their file order is lost.

## Launcher

Needs [Bun](https://bun.sh). Point an alias at the script in the installed plugin, or in a clone of this repo:

```sh
alias claude="$HOME/dev/claude-mods/account-guard/scripts/claude-account.ts"
```

- A `CLAUDE_CONFIG_DIR` you already set wins over the rules.
- For `~/.claude` the launcher leaves `CLAUDE_CONFIG_DIR` unset. Set to `~/.claude`, Claude Code would move its global config and keychain entry.
- For any other dir, the launcher creates it and links these items from `~/.claude` that it does not already hold: `settings.json`, `CLAUDE.md`, `plugins`, `skills`, `agents`, `commands`, `projects`. So settings, plugins and auto-memory stay shared, and only the login differs.
- Not shared: `.claude.json` in each dir. It holds the login, and also user-scope MCP servers, so add those again per account.

Sign in once per account: start `claude` in a matching folder and run `/login`.

## Install

```
/plugin marketplace add alanrsoares/claude-mods
/plugin install account-guard@alan-mods
```
