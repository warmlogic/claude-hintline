# Review instructions

hintline draws one dim line of usage figures under Claude Code's prompt, plus an optional status line script. The rules a change must follow, and why, are in [`AGENTS.md`](AGENTS.md); this file says how to weigh what you find.

Judge a finding by what someone with the plugin installed would see, not by what is theoretically possible.

**Flag:**

- A figure that is wrong, stale, or misleading, or a part that hides a warning (`⚠ hand off`, `cache cold`).
- A failed read that replaces good figures, or an error that escapes a hook.
- A hook that acts on a subagent's events when it means the main session's.
- Added cost per draw or per refresh: a launched process, a measurement in the render hook, a refresh that changes nothing.
- Anything that rewrites Claude Code's own text or drops another plugin's.
- Docs or a PR description that contradict the code.

**Don't flag:**

- A case the README leaves out. It covers what a user needs; the exact rules belong in `AGENTS.md`.
- A missing guard, or a missing test harness, for something no user would hit. Simpler is the goal.
- Markdown formatting, or anything the four checks in `AGENTS.md` already report.

When the same kind of finding recurs, say so once and name the rule it implies.

## Accepted limits

These are decided; don't re-report them.

- `claude plugin test` drives `line.ts` only. The hook wiring in `register.ts` has no automated test and is checked in a live session.
- The figures can lag by up to 30 seconds, and a model or settings change shows after the next turn.
- After a model switch and before the next message, the cache part still describes the previous model's cache.
- The same cache-miss cause twice in a row goes unseen the second time.
- Auto-compact can fire before `⚠ hand off` shows when the compaction window is set below about 132k tokens.
