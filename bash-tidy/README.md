<img src=".claude-plugin/icon.png" alt="bash-tidy icon" width="64" />

# bash-tidy

Cleans up `Bash` tool calls:

- Strips leading `cd <cwd> &&` or `cd <cwd>;` chains matching the session's working directory.
- Refuses a lone `cat`, `grep`/`egrep`/`fgrep`, or `sed -i` / `sed --in-place` (no pipes, chains, redirects, or substitutions) that `Read`, `Grep`, or `Edit` can do. The refusal tells the model which tool to use, so you are not asked. It refuses only when the session has that tool.
- Only tightens: a `deny` from a permission rule or another mod stands.

## Install

```
/plugin marketplace add alanrsoares/claude-mods
/plugin install bash-tidy@alan-mods
```
