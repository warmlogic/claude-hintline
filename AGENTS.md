# AGENTS.md — hintline developer guide

This is the canonical contributor guide, at the repo root. `.claude/CLAUDE.md` is a symlink to this file, so Claude Code loads the same content as project memory.

A Claude Code plugin (a mod: TypeScript function hooks run in-process by Claude Code) that appends model, context, and rate-limit usage to the prompt hint, plus an optional status line script. The design goal is zero process launches per refresh.

## Checks

```bash
claude plugin validate .          # manifest + what the module hooks and calls ("No version specified" is expected)
claude plugin test .              # hooks/*.test.ts, via claude-code/testing
tsc -p .                          # type-check; the types are laid on first load (see below)
bash tests/test-statusline.sh     # status line script, hermetic (mktemp repos)
```

All four must pass before committing. `tsconfig.json` extends `.claude-plugin/types/tsconfig.json`, which Claude Code writes (gitignored) the first time it loads the mod from a folder you own: run `claude --plugin-dir .` once.

## Project layout

```text
hooks/
  hooks.json        # { "modules": ["./register.ts"] }
  register.ts       # hooks: refresh on session.start / turn.complete / a 30 s clock; turn.step spots a cache miss and turn.start clears it; draw on ui.render PromptHint
  line.ts           # pure formatting (no `$`), so tests drive it directly
  line.test.ts
types/index.d.ts    # $.state contract: 'hintline'.usage
statusline/
  statusline.sh     # optional status line script; users copy it (plugins can't set statusLine)
tests/
  test-statusline.sh
```

## Non-obvious design decisions

- **Refresh in events, read in render.** `session.start`, `turn.complete`, and a 30-second `$.clock.every` measure the figures and store them in a `$.state` atom; the `PromptHint` render hook only reads the atom, since it runs per draw. A write to the atom redraws its readers.
- **Compose, never replace.** `PromptHint`'s `tail` is one string every plugin shares, so the hook puts its piece first in `e.props.tail` (other plugins append after it, whichever runs first) and never rewrites `hint` (which would replace Claude Code's own line). The terminal draws `tail` dim only.
- **No band, no pinned status.** The `AbovePrompt` band leaves a blank row beneath it that a plugin can't remove, and `$.ui.status` is drawn with a forced `⚠ <plugin>:` label. The hint tail has neither.
- **Failures are logged, never raised.** `refresh` catches and logs to `$.ui.log`, so a failed measurement leaves the last figures in place and never breaks the hook it rode on.
- **Rate-limit windows are data, not code.** Every window in `$.session.usage().rateLimits` is a candidate (Claude Code reports `five_hour`, `seven_day`, and on a gateway `spend_limit`; its per-model weekly limits, such as Fable's, don't reach mods); `<number word>_<hour|day|week>` kinds get a short label (`5h`, `7d`), and any other kind (`spend_limit`) is shown as given rather than guessed at. The percentage is how much is used, like the context figure beside it; the README says so, and the line doesn't, to stay short. Every window shows whenever the line fits, longest first and a kind of unknown length before those, so nothing comes or goes at a usage threshold.
- **Slowest to change first.** The line runs model, limits, context, cache: the account's figures, then the session's. The cache part, which hides on every turn, is last, so nothing after it shifts.
- **A narrow row gives up the least useful parts first.** Claude Code cuts the tail from the right, which would lose the cache and context parts first, though they matter most before a send. So when the line doesn't fit, `usageLine` gives up one part at a time until it does: the model's window tag, every longer limit under 50% used (all in one step), the shortest limit under 50%, the model name. `⚠ hand off`, context, cache, and any limit that reads 50% or more (rounded, as drawn) always stay. The parts are picked to fit both idle and mid-turn, when `esc to interrupt` takes 19 columns and the cache part hides, so nothing but the cache part comes or goes with a turn. Typing also hides some of the hint's items, and a turn hides manual mode's `? for shortcuts`, so `restingRow` measures the row as it last was with an empty prompt; `tailRoom` still never gives the line more room than the row on screen leaves. The room is `e.viewport.columns` less the text ahead of ours; `e.props.hint` lacks the mode label (`⏵⏵ auto mode on`), so `tailRoom` allows for accept-edits mode's: a longer one (bypass permissions) can still cut a tight line's end, but allowing for that would narrow lines that fit in every other mode. Another plugin's text isn't counted.
- **The cache state is read, not estimated.** `measure` takes `$.session.usage().promptCache` (`isWarm`, `expiresAt`, `recacheTokens`; absent before the first request and after `/clear`) and turns `expiresAt` into a relative `leftMs`, so `line.ts` stays clock-free. The part reads `cold` in the last minute. A rewrite of the conversation (a compaction, cleared tool results) shows as an absent `recacheTokens`, read as `cache compacted`: Claude Code's tracker records the compact request, so `isWarm` reads warm on a prefix the next message no longer uses, and `recacheTokens` is absent only while it expects that rebuild. `cache compacted` can lag a compaction by up to the 30 s clock, since Claude Code marks the rebuild after its `session.compact` hooks return. A miss comes from `lastMissCauses`, which `turn.step` (main loop: `agentId` absent, `usage` present) reads after `next` and compares by value with a baseline seeded at `session.start`; a changed list holding a client-change code (`PromptCacheChange`; not `ttl_expired_*`, `likely_server_side`, `unknown`) sets the miss, which `cache miss: <cause>` shows in place of the countdown while the cache is warm (cold and compacted outrank it, so a cost warning is never hidden), until the main loop's next `turn.start` clears it. The baseline and miss live in `register`'s scope, not the atom, since `refresh` skips writing an unchanged line. Accepted gap: the same cause twice in a row is an unchanged list and goes unseen. There's no fallback for Claude Code before 2.1.333, which reports no `promptCache`; the part is then absent.
- **Context counts against the compaction window.** The figure's denominator is `context.breakdown.rawMaxTokens` from `$.session.usage({ breakdown: 'summary' })` (a local estimate that sends no requests but walks the whole conversation, so `session.start` and `turn.complete` read it into `register`'s scope and the 30 s clock reuses it; the window changes only with the model or settings, which a turn picks up), the window auto-compact fires at; without a breakdown it falls back to `context.window`, the model's. Only the window comes from the breakdown: the token count stays `context.tokens`, the status line's figure. The model's own window shows as a tag on the model name (`Opus 5.5 (1M)`), from `context.window`; it's the first part a narrow row gives up.
- **One hand-off alert, on context only.** `⚠ hand off` follows the context figure, with no separator, from 75% of the compaction window: it's about that figure, and there only the cache part moves when it appears. Rate-limit windows belong to the account, so a fresh session wouldn't reset them.
- **Model names are parsed, never guessed.** `prettyModel` names an ID only when it matches `claude-<family>-<major>[-<minor>]` with the known suffixes; anything else, including the older `claude-3-5-sonnet` order, is shown raw.
- **No PR number.** Claude Code's footer already shows `PR #N` with its review state (`prStatusFooterEnabled`).
- **The status line's input keys** (`workspace.current_dir`, `workspace.git_worktree`, `workspace.repo.{host,owner,name}`) are defined in Claude Code's [status line docs](https://code.claude.com/docs/en/statusline); a key that changes degrades silently to the folder-name fallback.
- **The status line launches nothing.** Bash pattern matching instead of `jq`, `.git/HEAD` instead of `git`, `workspace.repo` (parsed from `origin` by Claude Code) for the link, and only `${var}`-braced expansions next to non-ASCII glyphs: bash 3.2 reads the bytes of `⎇` as part of an unbraced variable name. `workspace.repo`'s keys are matched inside that object only, since other objects also have a `name`.

## Unversioned

No `version` field, here or in the marketplace catalog entry: Claude Code keys an unversioned install by the source's commit SHA, so every merge to `main` is a release. The catalog entry's `description` must equal `.claude-plugin/plugin.json`'s, verbatim.
