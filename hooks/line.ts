// Pure formatting, kept apart from the hooks so tests can drive it directly.

import type { Limit, Usage } from '../types'

export type { Limit, Usage }

const MS_PER_MINUTE = 60_000
const MS_PER_HOUR = 3_600_000
const MS_PER_DAY = 24 * MS_PER_HOUR
// Windows other than the shortest show only from this much used: a weekly
// limit at 10% is noise most of the week.
const SECONDARY_SHOW_PERCENT = 50
// Causes Claude Code reports for a miss that the client didn't make: an
// expiry, or a guess. Any other code is a change the client made.
const NON_CHANGE_CAUSES = new Set(['ttl_expired_5m', 'ttl_expired_1h', 'likely_server_side', 'unknown'])
// Past this share of the compaction window, a fresh session is cheaper than
// carrying this one on, and the next auto-compact is near.
const HANDOFF_WINDOW_SHARE = 0.75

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

/**
 * The windows worth showing: the shortest known window always, every other
 * window only from SECONDARY_SHOW_PERCENT used. With no known window, the
 * first reported one stands in as the shortest.
 */
export function visibleLimits(limits: readonly Limit[]): Limit[] {
  const ranked = limits
    .map((limit, i) => {
      const window = parseWindow(limit.kind)
      const hours = window ? window.count * (UNIT_HOURS[window.unit] ?? Number.POSITIVE_INFINITY) : Number.POSITIVE_INFINITY
      return { limit, hours, i }
    })
    .sort((a, b) => a.hours - b.hours || a.i - b.i)
  const primary = ranked[0]?.limit
  return ranked
    .filter(({ limit }) => limit === primary || limit.percent >= SECONDARY_SHOW_PERCENT)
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

/**
 * `⚠ hand off · Opus 5.5 (1M) · 317k/400k · cache 51m · 5h: 63% ↺1h44m`, each part
 * dropped when unknown; the cache part also while a turn runs, since each
 * request renews the cache.
 */
export function usageLine(usage: Usage, isWorking = false): string {
  const limits = usage.limits ?? []
  const parts: string[] = []
  const { usedTokens, windowTokens } = usage
  const hasContext = usedTokens !== undefined && windowTokens !== undefined
  if (hasContext && usedTokens >= windowTokens * HANDOFF_WINDOW_SHARE) parts.push('⚠ hand off')
  if (usage.model) {
    const { modelWindowTokens } = usage
    parts.push(modelWindowTokens === undefined ? prettyModel(usage.model) : `${prettyModel(usage.model)} (${tokens(modelWindowTokens)})`)
  }
  if (hasContext) parts.push(`${tokens(usedTokens)}/${tokens(windowTokens)}`)
  const cache = isWorking ? undefined : cachePart(usage.cache)
  if (cache) parts.push(cache)
  for (const limit of visibleLimits(limits)) {
    const remaining = limit.resetsInMs
    const reset = remaining !== undefined && remaining > 0 ? ` ↺${countdown(remaining)}` : ''
    parts.push(`${windowLabel(limit.kind)}: ${Math.round(limit.percent)}%${reset}`)
  }
  return parts.join(' · ')
}
