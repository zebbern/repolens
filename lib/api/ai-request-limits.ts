/**
 * Size limits for AI request bodies. Shared by the routes that enforce them and
 * the browser transport that compacts a conversation to stay below them.
 */
export const AI_REQUEST_LIMITS = {
  bodyBytes: 2 * 1024 * 1024,
  messages: 200,
  /**
   * Sanity ceiling only. One agent turn is a single assistant message that gains
   * several parts per tool step, so the byte limits are what bound real requests.
   */
  partsPerMessage: 2_000,
  textPartBytes: 128 * 1024,
  toolPartBytes: 1024 * 1024,
  aggregateMessageBytes: Math.floor(1.5 * 1024 * 1024),
  /** Characters in the file tree sent as repository context. */
  structureChars: 200_000,
} as const
