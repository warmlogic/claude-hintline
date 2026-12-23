// Pure formatting, kept apart from the hooks so tests can drive it directly.

import type { Limit, Usage } from '../types'

export type { Limit, Usage }

const MS_PER_MINUTE = 60_000
const MS_PER_HOUR = 3_600_000
const MS_PER_DAY = 24 * MS_PER_HOUR
// Causes Claude Code reports for a miss that the client didn't make: an
// expiry, or a guess. Any other code is a change the client made.
const NON_CHANGE_CAUSES = new Set(['ttl_expired_5m', 'ttl_expired_1h', 'likely_server_side', 'unknown'])
// Past this share of the compaction window, a fresh session is cheaper than
// carrying this one on, and the next auto-compact is near.
const HANDOFF_WINDOW_SHARE = 0.75
// A line too long for its row gives up only limits that read below this much used.
const KEEP_LIMIT_PERCENT = 50
// How many parts a line can give up (`usageLine`).
const MAX_CUTS = 4
// The hint row's indent (2) and the cells left empty at its right edge (3).
const ROW_MARGIN_COLUMNS = 5
// `⏵⏵ accept edits on ` with its space. Bypass mode's label is longer, so there the
// end of a tight line is cut; allowing for it would narrow lines that fit in every other mode.
const MODE_LABEL_COLUMNS = 19
const SEPARATOR = ' · '
const INTERRUPT_HINT = 'esc to interrupt'
// Shows only while idle, in manual mode without a status line command
const SHORTCUTS_HINT = '? for shortcuts'
// Shows in every mode but manual
const MODE_CYCLE_HINT = '(shift+tab to cycle)'

const NUMBER_WORDS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6,
  seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
}
const UNIT_HOURS: Record<string, number> = { hour: 1, day: 24, week: 168 }

/**
 * A model ID as people say it: `claude-opus-5-5[1m]` → `Opus 5.5`,
 * `claude-haiku-4-5-20251001` → `Haiku 4.5`. Strips a provider prefix
 * (`us.anthropic.`), a `[1m]`-style suffix, a `-` or `@` date, and a `-v1:0`
 * revision. An older `claude-3-5-sonnet`-style ID, or any other shape, is
 * shown as given, never guessed at.
 */
export function prettyModel(id: string): string {
  const match = /claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:[-@]\d{8})?(?:-v\d+(?::\d+)?)?(?:\[[^\]]*\])?$/.exec(id)
  const [, family, major, minor] = match ?? []
  if (!family || !major) return id
  // `-0` is a spelled-out major release: claude-opus-4-0 is Opus 4
  return `${family[0]!.toUpperCase()}${family.slice(1)} ${minor && minor !== '0' ? `${major}.${minor}` : major}`
}

/** Compact token count: `417k`, `1M`, `1.5M`. */
export function tokens(count: number): string {
  // Choose the unit after rounding, so 999_600 reads 1M rather than 1000k
  const thousands = Math.round(count / 1000)
  if (thousands >= 1000) return `${Number((count / 1_000_000).toFixed(1))}M`
  return `${thousands}k`
}

/** Time until reset, minutes always shown below a day: `3d04h`, `1h44m`, `2h03m`, `41m`. */
export function countdown(ms: number): string {
  if (ms >= MS_PER_DAY) {
    const days = Math.floor(ms / MS_PER_DAY)
    const hours = Math.floor((ms % MS_PER_DAY) / MS_PER_HOUR)
    return `${days}d${String(hours).padStart(2, '0')}h`
  }
  const hours = Math.floor(ms / MS_PER_HOUR)
  const minutes = Math.floor((ms % MS_PER_HOUR) / MS_PER_MINUTE)
  return hours > 0 ? `${hours}h${String(minutes).padStart(2, '0')}m` : `${minutes}m`
}

/** A window kind's count and unit (`five_hour` → 5, `hour`), or undefined for any other shape. */
function parseWindow(kind: string): { count: number; unit: string } | undefined {
  const [, word, unit] = /^([a-z]+)_(hour|day|week)$/.exec(kind) ?? []
  const count = word === undefined ? undefined : NUMBER_WORDS[word]
  return count !== undefined && unit !== undefined ? { count, unit } : undefined
}

/** A window's label: `five_hour` → `5h`, `seven_day` → `7d`; any other kind as given (`spend_limit`). */
export function windowLabel(kind: string): string {
  const window = parseWindow(kind)
  return window ? `${window.count}${window.unit[0]}` : kind
}

/** A window's length in hours; endless for a kind with no known length (`spend_limit`). */
function windowHours(kind: string): number {
  const window = parseWindow(kind)
  return window ? window.count * (UNIT_HOURS[window.unit] ?? Number.POSITIVE_INFINITY) : Number.POSITIVE_INFINITY
}

/** Every limit, the longest window first, as the line runs from slowest to change to fastest. */
export function orderLimits(limits: readonly Limit[]): Limit[] {
  return limits
    .map(limit => ({ limit, hours: windowHours(limit.kind) }))
    .sort((a, b) => (a.hours === b.hours ? 0 : b.hours - a.hours))
    .map(({ limit }) => limit)
}

/**
 * The first client-change cause in `current` when `current` differs from
 * `previous` (compared by value), else undefined: a changed list that holds
 * only expiries or guesses is no miss worth naming. A repeat of the same list
 * goes unseen.
 */
export function newMissCause(previous: readonly string[] | undefined, current: readonly string[] | undefined): string | undefined {
  // Codes hold no commas, so the joined string compares by value
  if (current === undefined || String(current) === String(previous)) return undefined
  return current.find(cause => !NON_CHANGE_CAUSES.has(cause))
}

/** A miss cause as people say it, short for the right-truncated hint: `model_changed` → `model`, `messages_rewritten` → `messages rewritten`. */
function missLabel(cause: string): string {
  return cause.replace(/_changed$/, '').replaceAll('_', ' ')
}

/**
 * The prompt cache, first match wins: `cache compacted` (a rebuild is
 * expected), `cache cold ~412k` (expired, or under a minute left, the safe
 * side for a cost warning: the tokens the next message re-writes), else while
 * warm `cache miss: model` (the last request missed because of that change) or
 * `cache 51m` (minutes left). A miss only replaces the countdown, so a cost
 * warning is never hidden behind it. Undefined when Claude Code reports no cache.
 */
function cachePart(cache: Usage['cache']): string | undefined {
  if (cache === undefined) return undefined
  if (cache.recacheTokens === undefined) return 'cache compacted'
  if (!cache.isWarm || cache.leftMs === undefined || cache.leftMs < MS_PER_MINUTE) {
    return `cache cold ~${tokens(cache.recacheTokens)}`
  }
  return cache.missCause !== undefined ? `cache miss: ${missLabel(cache.missCause)}` : `cache ${countdown(cache.leftMs)}`
}

/** One draw of the line, giving up the first `cuts` parts of the list in `usageLine`'s doc. */
function drawLine(usage: Usage, isWorking: boolean, cuts: number): string {
  const parts: string[] = []
  const { model, modelWindowTokens, usedTokens, windowTokens } = usage
  if (model && cuts < 4) {
    const tag = modelWindowTokens === undefined || cuts >= 1 ? '' : ` (${tokens(modelWindowTokens)})`
    parts.push(`${prettyModel(model)}${tag}`)
  }
  orderLimits(usage.limits ?? []).forEach((limit, i, all) => {
    const isShortest = i === all.length - 1
    // Rounded, so what is kept follows the figure on screen
    const percent = Math.round(limit.percent)
    if (percent < KEEP_LIMIT_PERCENT && cuts >= (isShortest ? 3 : 2)) return
    const remaining = limit.resetsInMs
    const reset = remaining !== undefined && remaining > 0 ? ` ↺${countdown(remaining)}` : ''
    parts.push(`${windowLabel(limit.kind)}: ${percent}%${reset}`)
  })
  if (usedTokens !== undefined && windowTokens !== undefined) {
    const alert = usedTokens >= windowTokens * HANDOFF_WINDOW_SHARE ? ' ⚠ hand off' : ''
    parts.push(`${tokens(usedTokens)}/${tokens(windowTokens)}${alert}`)
  }
  const cache = isWorking ? undefined : cachePart(usage.cache)
  if (cache) parts.push(cache)
  return parts.join(SEPARATOR)
}

/** The columns the line has while idle, and while a turn runs. */
export type Room = { idle: number; working: number }

const UNLIMITED_ROOM: Room = { idle: Number.POSITIVE_INFINITY, working: Number.POSITIVE_INFINITY }

/**
 * `Opus 5.5 (1M) · 7d: 58% ↺3d04h · 5h: 63% ↺1h44m · 317k/400k ⚠ hand off · cache 51m`,
 * slowest to change first. Each part is dropped when unknown; the cache part
 * also while a turn runs, since each request renews the cache.
 *
 * A line that doesn't fit gives up one more part at a time until it does: the
 * model's window, the longer limits under KEEP_LIMIT_PERCENT, the shortest
 * limit under it, the model. The rest always stays. It must fit both idle and
 * mid-turn, whichever is drawn, so no part comes or goes with a turn but the cache.
 */
export function usageLine(usage: Usage, isWorking = false, room: Room = UNLIMITED_ROOM): string {
  const fits = (cuts: number) =>
    drawLine(usage, false, cuts).length <= room.idle && drawLine(usage, true, cuts).length <= room.working
  let cuts = 0
  while (cuts < MAX_CUTS && !fits(cuts)) cuts++
  return drawLine(usage, isWorking, cuts)
}

/** What one draw says of the hint row: `PromptHint`'s props of the same names. */
type HintDraw = { hint: string; isDraft: boolean; isWorking: boolean }

/** The hint as last drawn with an empty prompt, and whether SHORTCUTS_HINT shows on this row while idle. */
export type RestingRow = { hint: string; hasShortcuts: boolean }

/**
 * The row to measure for this draw. Typing hides some of the hint's items
 * (`← 1 agent`), so a draft keeps the row from before it, and a turn hides
 * SHORTCUTS_HINT, so it's remembered through one, unless MODE_CYCLE_HINT shows
 * the mode has changed: dropped parts don't come back only to go again.
 */
export function restingRow(last: RestingRow | undefined, now: HintDraw): RestingRow {
  if (now.isDraft) return last ?? { hint: now.hint, hasShortcuts: false }
  const items = now.hint.split(SEPARATOR)
  const isRemembered = now.isWorking && last?.hasShortcuts === true && !items.includes(MODE_CYCLE_HINT)
  return { hint: now.hint, hasShortcuts: isRemembered || items.includes(SHORTCUTS_HINT) }
}

/**
 * The columns left for the tail after Claude Code's own text. `hint` lacks the
 * mode label ahead of it (`⏵⏵ auto mode on`), so MODE_LABEL_COLUMNS stands in
 * for it. Two hints come and go with a turn, so each counts against its own
 * state's room, whichever is on the row now: INTERRUPT_HINT mid-turn and, on a
 * row that has it, SHORTCUTS_HINT idle. `row` is only a memory, so the state
 * being drawn never gets more room than the row on screen leaves.
 */
export function tailRoom(columns: number | undefined, row: RestingRow, now: HintDraw): Room {
  if (columns === undefined) return UNLIMITED_ROOM
  const roomBeside = (hint: string) => columns - ROW_MARGIN_COLUMNS - MODE_LABEL_COLUMNS - hint.length - SEPARATOR.length
  const steadyItems = row.hint.split(SEPARATOR).filter(item => !item.endsWith(' to interrupt') && item !== SHORTCUTS_HINT)
  const steady = roomBeside(steadyItems.join(SEPARATOR))
  const idle = row.hasShortcuts ? steady - SHORTCUTS_HINT.length - SEPARATOR.length : steady
  const working = steady - INTERRUPT_HINT.length - SEPARATOR.length
  const onScreen = roomBeside(now.hint)
  return now.isWorking ? { idle, working: Math.min(working, onScreen) } : { idle: Math.min(idle, onScreen), working }
}
