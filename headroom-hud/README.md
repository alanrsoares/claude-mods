<img src=".claude-plugin/icon.png" alt="headroom-hud icon" width="64" />

# headroom-hud

HUD band above the prompt (and docked side pane) showing model/effort, context usage, session cost, and [headroom](https://github.com/chopratejas/headroom) proxy savings.

## What it shows

- **Band / side pane**: model, effort, context gauge (respecting `autoCompactWindow`, `CLAUDE_CODE_AUTO_COMPACT_WINDOW`, and `CLAUDE_AUTOCOMPACT_PCT_OVERRIDE`), session cost, running subagents, proxy savings/version, and a `[compact]` button. Auto-docks as a side pane in fullscreen terminals `≥144` cols (adding top context categories, turns-left estimate, session age, prompt-cache warmth countdown, turn-cost sparkline, and 5h/7d rate-limit windows) and hides the band.
- **Colors**: the context gauge heats green → yellow → red against the auto-compact point, not the full window. `[compact]` stays dim while context is green. `⛁` is prompt-cache warmth; it turns yellow under 1 minute and when cold, and a cold cache shows the tokens that the next request caches again. `⛁ miss:` names what changed at the latest cache miss.
- **Agents**: the side pane lists up to 3 running subagents, each with its task, tokens, and estimated cost.
- **Motion**: the spinner, the gauge sweep, and the breathing percent respect the reduced-motion setting. VS Code and mobile show a still frame.
- **Proxy metrics**: `Δ` is proxy traffic since session start (across concurrent sessions); `Σ` is lifetime total, plus the provider cache discount. A proxy that stops answering shows `○ down`.
- **Update check**: toasts once per PyPI release when `headroom-ai` is newer than the running proxy.

## Load order

If you also use `laya-router` with `lowerEffort`, list it before `headroom-hud` in `CLAUDE_CODE_PLUGIN_DIRS`. The HUD reads the effort of a request as the mods before it left it, so the other order shows the effort before the router lowers it.

## Commands & compaction

- `/hud`: toggle the side pane at any width, also while a turn runs.
- `/compact` (no args) or `[compact]`: asks Haiku for main session topics so you can pick what to keep before compacting.
- **Context nudge**: at 90% context, or 5 points before auto-compact if that comes first, toasts once. The next prompt tells the model to suggest `/clear` at the next seam, or to queue a compaction via `mcp__headroom-hud__compact` if the work must continue. You confirm after the turn. Rearms below 65%, or 15 points under the nudge point if that is lower.

## Configuration

Toggle sections live in `/config` (under `headroom-hud.*`, all enabled by default):

| Option | Controls |
| --- | --- |
| `autoDock` | Auto-open side pane in fullscreen terminals `≥144` cols |
| `showCost` | Session USD cost and per-turn cost sparkline |
| `showCategories` | Top used context categories in the side pane |
| `showTurnsLeft` | Estimated turns remaining before compaction |
| `showElapsed` | Session duration (`⏱`) |
| `showCache` | Prompt-cache warmth countdown (`⛁ warm/cold`) |
| `showAgents` | Running subagents badge and rows (`⚡`) |
| `showRateLimits` | 5h / 7d / spend rate-limit windows |
| `showProxy` | Headroom proxy savings and version |

## Environment

| Variable | Default | Purpose |
| --- | --- | --- |
| `ANTHROPIC_BASE_URL` | `http://127.0.0.1:8787` | Headroom proxy URL. Proxy stats are omitted if the endpoint is not headroom. |

## Install

```
/plugin marketplace add alanrsoares/claude-mods
/plugin install headroom-hud@alan-mods
```
