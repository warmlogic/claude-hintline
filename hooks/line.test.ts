import { describe, expect, test } from 'claude-code/testing'

import { countdown, newMissCause, orderLimits, prettyModel, restingRow, tailRoom, tokens, usageLine, windowLabel } from './line'

describe('prettyModel', () => {
  test('names a model ID the way people say it', async () => {
    expect(prettyModel('claude-opus-5-5[1m]')).toBe('Opus 5.5')
    expect(prettyModel('claude-sonnet-5-5')).toBe('Sonnet 5.5')
    expect(prettyModel('claude-haiku-4-5-20251001')).toBe('Haiku 4.5')
    expect(prettyModel('claude-fable-5-1')).toBe('Fable 5.1')
    expect(prettyModel('us.anthropic.claude-opus-5-5-v1:0')).toBe('Opus 5.5')
    expect(prettyModel('claude-opus-4-1@20250805')).toBe('Opus 4.1')
    expect(prettyModel('claude-opus-4-0')).toBe('Opus 4')
  })
  test('keeps an ID in no known shape', async () => {
    expect(prettyModel('gpt-x')).toBe('gpt-x')
    expect(prettyModel('Opus 5.5')).toBe('Opus 5.5')
    expect(prettyModel('claude-3-5-sonnet-20241022')).toBe('claude-3-5-sonnet-20241022')
    expect(prettyModel('claude-mythos-preview')).toBe('claude-mythos-preview')
  })
})

describe('tokens', () => {
  test('uses k under a million and M from a million', async () => {
    expect(tokens(417_000)).toBe('417k')
    expect(tokens(1_000_000)).toBe('1M')
    expect(tokens(1_500_000)).toBe('1.5M')
    expect(tokens(200_000)).toBe('200k')
    expect(tokens(999_600)).toBe('1M')
  })
})

describe('countdown', () => {
  test('always shows minutes', async () => {
    expect(countdown((1 * 60 + 44) * 60_000)).toBe('1h44m')
    expect(countdown((2 * 60 + 3) * 60_000)).toBe('2h03m')
    expect(countdown(41 * 60_000)).toBe('41m')
  })
  test('switches to days and hours from a day out', async () => {
    expect(countdown((3 * 24 + 4) * 3_600_000 + 59 * 60_000)).toBe('3d04h')
  })
})

describe('windowLabel', () => {
  test('derives a label from the window kind', async () => {
    expect(windowLabel('five_hour')).toBe('5h')
    expect(windowLabel('ten_hour')).toBe('10h')
    expect(windowLabel('seven_day')).toBe('7d')
    expect(windowLabel('two_week')).toBe('2w')
  })
  test('keeps any other kind as given', async () => {
    expect(windowLabel('spend_limit')).toBe('spend_limit')
    expect(windowLabel('ninetynine_hour')).toBe('ninetynine_hour')
  })
})

describe('orderLimits', () => {
  const fiveHour = { kind: 'five_hour', percent: 10 }
  const weekly = { kind: 'seven_day', percent: 12 }
  const spend = { kind: 'spend_limit', percent: 5 }
  test('puts the shortest window last, whatever order they are reported in', async () => {
    expect(orderLimits([fiveHour, weekly])).toEqual([weekly, fiveHour])
    expect(orderLimits([weekly, fiveHour])).toEqual([weekly, fiveHour])
  })
  test('puts a kind with no known length first', async () => {
    expect(orderLimits([fiveHour, spend, weekly])).toEqual([spend, weekly, fiveHour])
  })
})

describe('usageLine', () => {
  test('draws every part', async () => {
    expect(
      usageLine({
        model: 'claude-opus-5-5[1m]',
        usedTokens: 317_000,
        windowTokens: 1_000_000,
        cache: { isWarm: true, leftMs: 51 * 60_000, recacheTokens: 317_000 },
        limits: [
          { kind: 'five_hour', percent: 63.2, resetsInMs: (1 * 60 + 44) * 60_000 },
          { kind: 'seven_day', percent: 81, resetsInMs: (2 * 24 + 6) * 3_600_000 },
        ],
      }),
    ).toBe('Opus 5.5 · 7d: 81% ↺2d06h · 5h: 63% ↺1h44m · 317k/1M · cache 51m')
  })
  test('drops the countdown once the window has reset', async () => {
    expect(usageLine({ limits: [{ kind: 'five_hour', percent: 30, resetsInMs: -5 }] })).toBe('5h: 30%')
  })
  test('shows every limit however little is used', async () => {
    expect(
      usageLine({ limits: [{ kind: 'five_hour', percent: 0 }, { kind: 'seven_day', percent: 1, resetsInMs: 41 * 60_000 }] }),
    ).toBe('7d: 1% ↺41m · 5h: 0%')
  })
  test('draws a limit at 100%, and a kind it does not know', async () => {
    expect(usageLine({ limits: [{ kind: 'five_hour', percent: 100 }] })).toBe('5h: 100%')
    expect(usageLine({ limits: [{ kind: 'spend_limit', percent: 40 }] })).toBe('spend_limit: 40%')
  })
  test('draws the rest when no limit is reported', async () => {
    expect(usageLine({ model: 'claude-opus-5-5', limits: [] })).toBe('Opus 5.5')
  })
  test('tags the model with its full window', async () => {
    expect(usageLine({ model: 'claude-opus-5-5', modelWindowTokens: 1_000_000 })).toBe('Opus 5.5 (1M)')
    expect(
      usageLine({ model: 'claude-sonnet-5-5', modelWindowTokens: 200_000, usedTokens: 50_000, windowTokens: 200_000 }),
    ).toBe('Sonnet 5.5 (200k) · 50k/200k')
  })
  test('adds no tag without a window or a model', async () => {
    expect(usageLine({ model: 'claude-opus-5-5' })).toBe('Opus 5.5')
    expect(usageLine({ modelWindowTokens: 1_000_000 })).toBe('')
  })
  test('drops what is unknown', async () => {
    expect(usageLine({ model: 'Sonnet' })).toBe('Sonnet')
    expect(usageLine({})).toBe('')
  })
})

describe('cache', () => {
  const plan = [{ kind: 'five_hour', percent: 10 }]
  const warm = (leftMs: number) => ({ isWarm: true, leftMs, recacheTokens: 412_000 })
  test('counts down while warm', async () => {
    expect(usageLine({ cache: warm(51 * 60_000), limits: plan })).toBe('5h: 10% · cache 51m')
    expect(usageLine({ cache: warm(3 * 60_000) })).toBe('cache 3m')
  })
  test('is cold from its last minute, with the tokens the next message re-writes', async () => {
    expect(usageLine({ cache: warm(60_000) })).toBe('cache 1m')
    expect(usageLine({ cache: warm(59_999) })).toBe('cache cold ~412k')
    expect(usageLine({ cache: warm(0) })).toBe('cache cold ~412k')
  })
  test('is cold when expired or when nothing is left to count', async () => {
    expect(usageLine({ cache: { isWarm: false, leftMs: 30 * 60_000, recacheTokens: 412_000 } })).toBe('cache cold ~412k')
    expect(usageLine({ cache: { isWarm: false, recacheTokens: 0 } })).toBe('cache cold ~0k')
    expect(usageLine({ cache: { isWarm: true, recacheTokens: 412_000 } })).toBe('cache cold ~412k')
  })
  test('reads compacted, never cold, while a rebuild is expected', async () => {
    expect(usageLine({ cache: { isWarm: true, leftMs: 51 * 60_000 } })).toBe('cache compacted')
    expect(usageLine({ cache: { isWarm: false } })).toBe('cache compacted')
  })
  test('names a miss, short, in place of the countdown while warm', async () => {
    expect(usageLine({ cache: { ...warm(51 * 60_000), missCause: 'model_changed' } })).toBe('cache miss: model')
    expect(usageLine({ cache: { ...warm(60_000), missCause: 'system_prompt_changed' } })).toBe('cache miss: system prompt')
    expect(usageLine({ cache: { ...warm(51 * 60_000), missCause: 'messages_rewritten' } })).toBe(
      'cache miss: messages rewritten',
    )
    expect(usageLine({ cache: { ...warm(51 * 60_000), missCause: 'tools_changed' }, limits: plan })).toBe(
      '5h: 10% · cache miss: tools',
    )
  })
  test('lets the cold warning win over a miss', async () => {
    expect(usageLine({ cache: { ...warm(59_999), missCause: 'model_changed' } })).toBe('cache cold ~412k')
    expect(usageLine({ cache: { isWarm: false, recacheTokens: 412_000, missCause: 'model_changed' } })).toBe(
      'cache cold ~412k',
    )
    expect(usageLine({ cache: { isWarm: true, recacheTokens: 412_000, missCause: 'model_changed' } })).toBe(
      'cache cold ~412k',
    )
  })
  test('lets compacted win over a miss', async () => {
    expect(usageLine({ cache: { isWarm: true, leftMs: 51 * 60_000, missCause: 'model_changed' } })).toBe('cache compacted')
  })
  test('is absent without a cache and hidden while a turn runs', async () => {
    expect(usageLine({ limits: plan })).toBe('5h: 10%')
    expect(usageLine({ cache: warm(51 * 60_000), limits: plan }, true)).toBe('5h: 10%')
    expect(usageLine({ cache: { isWarm: false }, limits: plan }, true)).toBe('5h: 10%')
    expect(usageLine({ cache: { isWarm: false, missCause: 'model_changed' }, limits: plan }, true)).toBe('5h: 10%')
  })
})

describe('a line with less room', () => {
  const usage = (weekly: number, fiveHour: number) => ({
    model: 'claude-opus-5-6',
    modelWindowTokens: 1_000_000,
    usedTokens: 182_000,
    windowTokens: 400_000,
    cache: { isWarm: true, leftMs: 51 * 60_000, recacheTokens: 182_000 },
    limits: [
      { kind: 'five_hour', percent: fiveHour, resetsInMs: (1 * 60 + 44) * 60_000 },
      { kind: 'seven_day', percent: weekly, resetsInMs: (3 * 24 + 4) * 3_600_000 },
    ],
  })
  const low = usage(34, 12)
  const full = 'Opus 5.6 (1M) · 7d: 34% ↺3d04h · 5h: 12% ↺1h44m · 182k/400k · cache 51m'
  // Room that only the idle line can run out of
  const idle = (columns: number) => ({ idle: columns, working: Number.POSITIVE_INFINITY })
  test('draws everything when it fits, or when the room is unknown', async () => {
    expect(usageLine(low)).toBe(full)
    expect(usageLine(low, false, idle(71))).toBe(full)
  })
  test('gives up one more part at each width it no longer fits', async () => {
    const steps: [number, string][] = [
      [70, 'Opus 5.6 · 7d: 34% ↺3d04h · 5h: 12% ↺1h44m · 182k/400k · cache 51m'],
      [65, 'Opus 5.6 · 5h: 12% ↺1h44m · 182k/400k · cache 51m'],
      [48, 'Opus 5.6 · 182k/400k · cache 51m'],
      [31, '182k/400k · cache 51m'],
    ]
    for (const [room, line] of steps) {
      expect(usageLine(low, false, idle(room))).toBe(line)
      expect(usageLine(low, false, idle(line.length))).toBe(line)
    }
  })
  test('shows the same parts idle and mid-turn, whichever has less room', async () => {
    const idleTight = { idle: 70, working: 70 }
    expect(usageLine(low, false, idleTight)).toBe('Opus 5.6 · 7d: 34% ↺3d04h · 5h: 12% ↺1h44m · 182k/400k · cache 51m')
    expect(usageLine(low, true, idleTight)).toBe('Opus 5.6 · 7d: 34% ↺3d04h · 5h: 12% ↺1h44m · 182k/400k')
    // The full mid-turn line is 59 long, so 58 doesn't fit it
    const turnTight = { idle: 77, working: 58 }
    expect(usageLine(low, false, turnTight)).toBe('Opus 5.6 · 7d: 34% ↺3d04h · 5h: 12% ↺1h44m · 182k/400k · cache 51m')
    expect(usageLine(low, true, turnTight)).toBe('Opus 5.6 · 7d: 34% ↺3d04h · 5h: 12% ↺1h44m · 182k/400k')
    expect(usageLine(low, true, { idle: 78, working: 59 })).toBe('Opus 5.6 (1M) · 7d: 34% ↺3d04h · 5h: 12% ↺1h44m · 182k/400k')
  })
  test('keeps a limit that reads 50% or more', async () => {
    expect(usageLine(usage(50, 49), false, idle(31))).toBe('7d: 50% ↺3d04h · 182k/400k · cache 51m')
    expect(usageLine(usage(49, 50), false, idle(31))).toBe('5h: 50% ↺1h44m · 182k/400k · cache 51m')
    expect(usageLine(usage(49.5, 49.4), false, idle(31))).toBe('7d: 50% ↺3d04h · 182k/400k · cache 51m')
  })
  test('never gives up the alert, context, or cache, even with no room', async () => {
    const heavy = { ...low, usedTokens: 317_000, cache: { isWarm: false, recacheTokens: 412_000 } }
    expect(usageLine(heavy, false, idle(0))).toBe('317k/400k ⚠ hand off · cache cold ~412k')
  })
})

describe('tailRoom', () => {
  type Draw = { hint: string; isDraft?: boolean; isWorking?: boolean }
  // The room at the last of these draws, 150 columns wide
  const roomAfter = (...draws: Draw[]) => {
    let row: ReturnType<typeof restingRow> | undefined
    let room = { idle: 0, working: 0 }
    for (const draw of draws) {
      const now = { isDraft: false, isWorking: false, ...draw }
      row = restingRow(row, now)
      room = tailRoom(150, row, now)
    }
    return room
  }
  // Indent 2, `⏵⏵ accept edits on` 18 and a space, ` · ` 3, right edge 3; `esc to interrupt · ` 19
  const roomFor = (hint: string) => ({ idle: 150 - 2 - 19 - hint.length - 3 - 3, working: 150 - 2 - 19 - hint.length - 3 - 3 - 19 })
  const cycle = '(shift+tab to cycle)'
  test('leaves out the text ahead of the tail, and mid-turn the interrupt hint too', async () => {
    expect(roomAfter({ hint: `${cycle} · x` })).toEqual(roomFor(`${cycle} · x`))
  })
  test('is the same mid-turn, wherever the interrupt hint sits', async () => {
    expect(roomAfter({ hint: `${cycle} · esc to interrupt · x`, isWorking: true })).toEqual(roomFor(`${cycle} · x`))
    expect(roomAfter({ hint: `${cycle} · esc to interrupt`, isWorking: true })).toEqual(roomFor(cycle))
    expect(roomAfter({ hint: 'esc to interrupt', isWorking: true })).toEqual(roomFor(''))
  })
  test('is the same while typing, which hides items', async () => {
    const before = { hint: `${cycle} · ← 1 agent` }
    expect(roomAfter(before, { hint: cycle, isDraft: true })).toEqual(roomFor(before.hint))
    expect(roomAfter(before, { hint: cycle, isDraft: true, isWorking: true })).toEqual(roomFor(before.hint))
  })
  test('keeps idle room for a shortcuts hint, which a turn hides', async () => {
    const idle = { hint: '? for shortcuts · x' }
    const room = { ...roomFor('x'), idle: roomFor('x').idle - 18 }
    expect(roomAfter(idle)).toEqual(room)
    expect(roomAfter(idle, { hint: '', isDraft: true }, { hint: 'esc to interrupt · x', isWorking: true })).toEqual(room)
  })
  test('keeps none for a shortcuts hint that was not there, or that a mode switch removed', async () => {
    const turn = { hint: 'esc to interrupt · x', isWorking: true }
    expect(roomAfter({ hint: 'x' }, turn)).toEqual(roomFor('x'))
    expect(roomAfter({ hint: '? for shortcuts · x' }, turn, { ...turn, hint: `${cycle} · esc to interrupt · x` })).toEqual(roomFor(`${cycle} · x`))
  })
  test('is never more than the row on screen leaves', async () => {
    // A mode switch while typing makes the hint longer than the one from before it
    expect(roomAfter({ hint: 'x' }, { hint: `${cycle} · x`, isDraft: true }).idle).toBe(roomFor(`${cycle} · x`).idle)
    // A rebound interrupt key, 3 longer than `esc`
    expect(roomAfter({ hint: 'ctrl+g to interrupt · x', isWorking: true })).toEqual({ ...roomFor('x'), working: roomFor('x').working - 3 })
  })
  test('is unlimited when the width is unknown', async () => {
    const now = { hint: 'x', isDraft: false, isWorking: false }
    expect(tailRoom(undefined, restingRow(undefined, now), now)).toEqual({ idle: Number.POSITIVE_INFINITY, working: Number.POSITIVE_INFINITY })
  })
})

describe('newMissCause', () => {
  test('is none when the causes are equal by value', async () => {
    expect(newMissCause(['model_changed'], ['model_changed'])).toBeUndefined()
    expect(newMissCause(['tools_changed', 'ttl_expired_1h'], ['tools_changed', 'ttl_expired_1h'])).toBeUndefined()
    expect(newMissCause(undefined, undefined)).toBeUndefined()
  })
  test('is none when the causes changed to expiry or a guess only', async () => {
    expect(newMissCause(['model_changed'], ['ttl_expired_5m'])).toBeUndefined()
    expect(newMissCause(undefined, ['ttl_expired_1h'])).toBeUndefined()
    expect(newMissCause(undefined, ['likely_server_side', 'unknown'])).toBeUndefined()
  })
  test('is none when the causes cleared', async () => {
    expect(newMissCause(['model_changed'], undefined)).toBeUndefined()
    expect(newMissCause(['model_changed'], [])).toBeUndefined()
  })
  test('names a change from a seeded absence', async () => {
    expect(newMissCause(undefined, ['model_changed'])).toBe('model_changed')
  })
  test('with several causes, takes the first client change', async () => {
    expect(newMissCause(undefined, ['ttl_expired_1h', 'tools_changed', 'model_changed'])).toBe('tools_changed')
    expect(newMissCause(['model_changed'], ['unknown', 'effort_changed'])).toBe('effort_changed')
  })
})

describe('hand-off alert', () => {
  const window = 400_000
  test('follows the context figure from 75% of the compaction window', async () => {
    expect(usageLine({ usedTokens: 299_999, windowTokens: window })).toBe('300k/400k')
    expect(usageLine({ usedTokens: 300_000, windowTokens: window })).toBe('300k/400k ⚠ hand off')
  })
  test('follows the window it is given', async () => {
    expect(usageLine({ usedTokens: 300_000, windowTokens: 1_000_000 })).toBe('300k/1M')
    expect(usageLine({ usedTokens: 750_000, windowTokens: 1_000_000 })).toBe('750k/1M ⚠ hand off')
  })
  test('ignores rate limits, which a fresh session would not reset', async () => {
    expect(usageLine({ limits: [{ kind: 'five_hour', percent: 95 }] })).toBe('5h: 95%')
  })
  test('needs a reading and a window to fire', async () => {
    expect(usageLine({ windowTokens: window })).toBe('')
    expect(usageLine({ usedTokens: 900_000 })).toBe('')
  })
})
