import { atom, read, update } from 'claude-code'
import type { EngineInterface as Engine, Register } from 'claude-code'

import type { Usage } from '../types'
import { newMissCause, usageLine } from './line'

// Refresh often enough for a countdown's minutes to stay right.
const COUNTDOWN_REFRESH_MS = 30_000

const usage = atom({ plugin: 'hintline', key: 'usage' } as const, null)

async function measure($: Engine, missCause: string | undefined): Promise<Usage> {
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
    usedTokens: figures.context.tokens,
    windowTokens: figures.context.window,
    limits: figures.rateLimits.map(limit => ({
      kind: limit.kind,
      percent: limit.percentUsed,
      resetsInMs: limit.resetsAt ? Date.parse(limit.resetsAt) - now : undefined,
    })),
  }
}

/** Re-measures and stores the figures, which redraws the hint; a failure is logged, never raised. */
async function refresh($: Engine, missCause: string | undefined): Promise<void> {
  try {
    const next = await measure($, missCause)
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
  let isBaselineSeeded = false

  on('session.start', async ($, e, next) => {
    const result = await next(e)
    try {
      // Seed from whatever is there, so a resumed session's old miss never shows as new
      missBaseline = (await $.session.usage()).promptCache?.lastMissCauses
      isBaselineSeeded = true
    } catch (error) {
      $.ui.log(`hintline: could not read the cache baseline (${error instanceof Error ? error.message : String(error)})`)
    }
    await refresh($, missCause)
    $.clock.every(COUNTDOWN_REFRESH_MS, () => void refresh($, missCause))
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
        if (isBaselineSeeded) missCause = newMissCause(missBaseline, current) ?? missCause
        missBaseline = current
        isBaselineSeeded = true
      } catch (error) {
        $.ui.log(`hintline: could not read the cache misses (${error instanceof Error ? error.message : String(error)})`)
      }
    }
    return result
  })

  // A new turn renews the cache and ends the last idle period's miss.
  on('turn.start', async ($, e, next) => {
    const result = await next(e)
    if (e.agentId === undefined) {
      missCause = undefined
      await refresh($, missCause)
    }
    return result
  })

  // `/compact` and an automatic compaction are no turn, so redraw once one lands
  // rather than leave the old countdown up until the clock fires.
  on('session.compact', async ($, e, next) => {
    const result = await next(e)
    if (e.agentId === undefined && !('skip' in result)) await refresh($, missCause)
    return result
  })

  // A turn moves the context and rate-limit figures.
  on('turn.complete', async ($, e, next) => {
    const result = await next(e)
    await refresh($, missCause)
    return result
  })

  // Model, context, cache and rate-limit usage, dim, after the hint line under the prompt.
  // `tail` is one string every plugin shares; this puts usage first, so another
  // plugin that appends its own piece lands after it whichever hook runs first.
  on('ui.render', { component: 'PromptHint' }, async ($, e, next) => {
    const current = await read($, usage)
    const text = current === null ? '' : usageLine(current, e.props.isWorking)
    if (!text) return next(e)
    const tail = [text, e.props.tail].filter(Boolean).join(' · ')
    return next({ ...e, props: { ...e.props, tail } })
  })
}
