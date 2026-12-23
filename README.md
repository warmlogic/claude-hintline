# hintline

Session info for Claude Code that costs (almost) nothing to draw. Two pieces, usable separately:

- **The plugin** adds model, context, prompt-cache, and rate-limit usage to the dim hint line under the prompt, drawn in-process by a [mod](https://code.claude.com/docs/en/plugins/mods/reference.md) (function hooks), so it launches no processes:

  ```text
  Opus 5.5 (1M) · 7d: 58% used ↺3d04h · 5h: 63% used ↺1h44m · 182k/400k · cache 51m
  ```

  The cache part reads Claude Code's prompt-cache state and hides while Claude is working. `cache 51m` is the time until the cache expires. `cache cold ~412k` means it expired and the next message re-writes ~412k tokens (not the context size). `cache compacted` means the conversation was rewritten (a compaction, or old tool results cleared), so the next message builds a smaller cache (expected). `cache miss: model` means the last request missed the cache because of that change; it shows in place of the countdown while the cache is warm, until the next message. The part reads cold from its last minute, deliberately: the safe side for a cost warning. There's no cache part before the first reply or when Claude Code reports nothing (e.g., right after `/clear`). The context figure counts against the auto-compact window (`/context`'s `Auto-compact window`), not the model's full window, since that's where the conversation gets compacted; the `(1M)` after the model name is that full window. From 75% of the auto-compact window, the line starts with `⚠ hand off`: a fresh session is likely cheaper than carrying this one on, and auto-compact is near.

  Each rate limit shows how much is used, then the time until it resets (`↺`). Every limit Claude Code reports is on the line, however little is used, the longest window first (a limit with no window length in its name, such as `spend_limit`, goes before those). The whole line runs from what changes slowest (the model) to what changes fastest (the cache). Labels come from the window's name (`five_hour` → `5h`), so a new window shows up without a code change; a name in any other shape is shown as given.

- **`statusline/statusline.sh`** is an optional [status line](https://code.claude.com/docs/en/statusline) script for where the session is: the repo name (a clickable link to its `origin`), the path within it, the linked worktree, and the branch. Outside a repo it shows the `~`-relative path. It launches nothing but `/bin/bash` itself:

  ```text
  my-repo/src (main)
  my-repo ⎇feature-wt (feature/x)
  ~/Documents/notes
  ```

Claude Code's own footer already shows the branch's `PR #N` with its review state, so neither piece repeats it.

## Why

A status line script runs on every refresh of every session. A typical one starts `jq` once per field plus a few `git` calls, which is 10+ process launches per refresh. On a laptop with an endpoint-security agent (EDR) that inspects every process launch, those launches add up to real CPU. This plugin draws the usage figures from inside Claude Code, and the script reads everything it needs with bash builtins: fields from the JSON input with pattern matching, the branch straight from `.git/HEAD`, and the repo identity from the `workspace.repo` field Claude Code already provides.

## Install

```text
/plugin marketplace add warmlogic/ai-plugin-marketplace
/plugin install hintline@ai-plugin-marketplace
```

The plugin needs a Claude Code build with mods (function-hook plugins). The mod API is early access and may change between releases.

### The status line (optional)

Plugins can't set the main status line, so this part is a download-and-configure step. Download the script:

```bash
curl -fsSL https://raw.githubusercontent.com/warmlogic/claude-hintline/main/statusline/statusline.sh -o ~/.claude/statusline.sh
```

Then point `statusLine` at it in `~/.claude/settings.json`, replacing any `statusLine` block already there:

```json
{
  "statusLine": {
    "type": "command",
    "command": "/bin/bash ~/.claude/statusline.sh"
  }
}
```

The status line updates on the next refresh; no restart needed. To update the script later, run the same `curl`. `/bin/bash` is deliberate. On macOS it starts in about 4 ms, versus about 10 ms for a Homebrew `bash` found first on `PATH`, and the script is written to run on its bash 3.2. A custom status line hides most of Claude Code's footer keyboard hints (e.g., `? for shortcuts`); that's Claude Code's behavior for any status line.

Repo links are [OSC 8](https://en.wikipedia.org/wiki/ANSI_escape_code#OSC) hyperlinks (Cmd+click on macOS), which need a terminal that supports them, such as iTerm2, Kitty, or WezTerm.

## Limits

- The status line matches JSON fields with bash patterns rather than a JSON parser, so a working directory containing a literal `"` shows wrong. That's the price of launching nothing.
- Claude Code cuts the usage line from the right when the terminal is too narrow: the cache part goes first, then context, then the shorter limits. The full line needs about 125 columns, and more with an alert.
- The usage figures refresh after each turn and every 30 seconds, so the countdown can lag by up to half a minute.

## Development

See [AGENTS.md](AGENTS.md).

## License

[MIT](LICENSE)
