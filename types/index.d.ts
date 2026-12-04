/** One rate-limit window as reported, e.g. kind `five_hour` or `seven_day`. */
export type Limit = {
  kind: string
  percent: number
  resetsInMs?: number
}

/** What one draw of the hint needs; each part left out when unknown. */
export type Usage = {
  model?: string
  /** The model's full context window (`context.window`), shown beside the model name. */
  modelWindowTokens?: number
  usedTokens?: number
  /** The compaction window (`/context`'s auto-compact window), else the model's. */
  windowTokens?: number
  limits?: Limit[]
  /** Claude Code's prompt-cache state; undefined before the first request or when nothing is reported. */
  cache?: {
    /** Time until the cache expires, relative like `Limit.resetsInMs`; undefined when nothing is cached. */
    leftMs?: number
    /** Whether the last request cached something that has not yet expired. */
    isWarm: boolean
    /** Tokens the next message re-writes; undefined while Claude Code expects a rebuild (a compaction). */
    recacheTokens?: number
    /** What the client changed to make the last request miss, as Claude Code's code (`model_changed`); undefined for none. */
    missCause?: string
  }
}

declare module 'claude-code' {
  interface PluginState {
    hintline: { usage: Usage | null }
  }
}
