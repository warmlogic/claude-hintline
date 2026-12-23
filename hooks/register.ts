import { atom, read, update } from 'claude-code'
import type { EngineInterface as Engine, Register } from 'claude-code'

import type { Usage } from '../types'
import { newMissCause, restingRow, tailRoom, usageLine } from './line'
import type { RestingRow } from './line'

// Refresh often enough for a countdown's minutes to stay right.
const COUNTDOWN_REFRESH_MS = 30_000

const usage = atom({ plugin: 'hintline', key: 'usage' } as const, null)

/**
 * The compaction window (`/context`'s auto-compact window), or undefined when
 * unreadable. Only a breakdown carries it; `summary` estimates locally and sends
 * no requests, but walks the whole conversation, so it's read once per turn,
 * not on every clock tick.
 */
async function readCompactWindow($: Engine): Promise<number | undefined> {
  try {
    return (await $.session.usage({ breakdown: 'summary' })).context.breakdown?.rawMaxTokens
  } catch (error) {
    $.ui.log(`hintline: could not read the compaction window (${error instanceof Error ? error.message : String(error)})`)
    return undefined
  }
}

async function measure($: Engine, missCause: string | undefined, compactWindow: number | undefined): Promise<Usage> {
  const [model, figures, now] = await Promise.all([$.session.model(), $.session.usage(), $.clock.now()])
  const cache = figures.promptCache
  return {
    model,
    cache: cache && {
      leftMs: cache.expiresAt === undefined ? undefined : cache.expiresAt - now,
      isWarm: cache.isWarm,
      recacheTokens: cache.recacheTokens,
      missCause,
    },
    modelWindowTokens: figures.context.window,
    usedTokens: figures.context.tokens,
    windowTokens: compactWindow ?? figures.context.window,
    limits: figures.rateLimits.map(limit => ({
      kind: limit.kind,
      percent: limit.percentUsed,
      resetsInMs: limit.resetsAt ? Date.parse(limit.resetsAt) - now : undefined,
    })),
  }
}

/** Re-measures and stores the figures, which redraws the hint; a failure is logged, never raised. */
async function refresh($: Engine, missCause: string | undefined, compactWindow: number | undefined): Promise<void> {
  try {
    const next = await measure($, missCause, compactWindow)
    const current = await read($, usage)
    // A write redraws the hint, so skip it when the visible text would not change
    if (current !== null && usageLine(current) === usageLine(next)) return
    await update($, usage, () => next)
  } catch (error) {
    $.ui.log(`hintline: could not refresh (${error instanceof Error ? error.message : String(error)})`)
  }
}

export const register: Register = on => {
  // The miss shown while idle, and the last `lastMissCauses` seen, which a new
  // miss is told from. Kept out of the atom, whose write is skipped when the text is unchanged.
  let missCause: string | undefined
  let missBaseline: readonly string[] | undefined
  // Changes only with the model or settings, which a turn picks up.
  let compactWindow: number | undefined
  // The hint row the line is measured against, which typing doesn't change.
  let row: RestingRow | undefined

  on('session.start', async ($, e, next) => {
    const result = await next(e)
    try {
      // Seed from whatever is there, so a resumed session's old miss never shows as new
      missBaseline = (await $.session.usage()).promptCache?.lastMissCauses
    } catch (error) {
      $.ui.log(`hintline: could not read the cache baseline (${error instanceof Error ? error.message : String(error)})`)
    }
    compactWindow = (await readCompactWindow($)) ?? compactWindow
    await refresh($, missCause, compactWindow)
    $.clock.every(COUNTDOWN_REFRESH_MS, () => void refresh($, missCause, compactWindow))
    return result
  })

  // A main-loop request that got a response may have missed the cache: a changed
  // `lastMissCauses` naming a client change is a miss, held until the next turn
  // starts (a later step that isn't a miss doesn't erase it). A subagent's
  // step (`agentId`) or a failed request doesn't count.
  on('turn.step', async function* ($, e, next) {
    const result = yield* next(e)
    if (e.agentId === undefined && result.usage !== null) {
      try {
        const current = (await $.session.usage()).promptCache?.lastMissCauses
        missCause = newMissCause(missBaseline, current) ?? missCause
        missBaseline = current
      } catch (error) {
        $.ui.log(`hintline: could not read the cache misses (${error instanceof Error ? error.message : String(error)})`)
      }
    }
    return result
  })

  // A new turn ends the last idle period's miss. No refresh: the part is hidden
  // while a turn runs, and turn.complete redraws it.
  on('turn.start', async ($, e, next) => {
    if (e.agentId === undefined) missCause = undefined
    return next(e)
  })

  // A turn moves the context and rate-limit figures, and picks up a model or settings change.
  on('turn.complete', async ($, e, next) => {
    const result = await next(e)
    if (e.agentId === undefined) compactWindow = (await readCompactWindow($)) ?? compactWindow
    await refresh($, missCause, compactWindow)
    return result
  })

  // Model, context, cache and rate-limit usage, dim, after the hint line under the prompt.
  // `tail` is one string every plugin shares; this puts usage first, so another
  // plugin that appends its own piece lands after it whichever hook runs first.
  on('ui.render', { component: 'PromptHint' }, async ($, e, next) => {
    const current = await read($, usage)
    row = restingRow(row, e.props)
    const room = tailRoom(e.viewport?.columns, row.hint, row.hasShortcuts)
    const text = current === null ? '' : usageLine(current, e.props.isWorking, room)
    if (!text) return next(e)
    const tail = [text, e.props.tail].filter(Boolean).join(' · ')
    return next({ ...e, props: { ...e.props, tail } })
  })
}
