<img src=".claude-plugin/icon.png" alt="ste100 icon" width="64" />

# ste100

Makes the model rewrite answers that break the ASD-STE100 sentence-length rule.

- **Stop gate:** when a main answer has a sentence over 25 words, a `Stop` hook blocks the stop once. The hook sends the long sentences back, and the model sends the answer again. The `stop_hook_active` flag limits this to one rewrite in each turn.
- **Status line:** each main answer shows `STE ✓` or `STE ⚠ ...`, with counts for `long` (more than 25 words), `passive` and `dense` (more than 6 sentences in a paragraph). Only `long` blocks, because STE100 permits passive voice in descriptive text.
- **Subagents:** adds a short STE100 note to the start of each subagent prompt. Subagents do not get SessionStart context, so they do not see the rules of the main session.
- **Exempt text:** the lint does not count code, paths, URLs or quoted text. It splits table cells and removes bold markers before it counts.

This mod does not add the STE100 rules to the prompt. Add them with a skill or with CLAUDE.md. The lint checks only sentence length and paragraph length, plus a rough passive-voice count. It does not check the STE100 dictionary.

A blocked answer costs one more model reply.

## Commands

- `/ste`: show current state (default: on).
- `/ste on` / `/ste off`: toggle STE100 mode.

## Install

```
/plugin marketplace add alanrsoares/claude-mods
/plugin install ste100@alan-mods
```
