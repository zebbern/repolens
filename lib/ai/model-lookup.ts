/**
 * Find the entry for a model in a table keyed by part of a model ID. The longest
 * matching key wins.
 *
 * A key that ends in a version number matches that version only: "gpt-4" covers
 * "gpt-4-0613" but not "gpt-4.1", and "claude-opus-4" covers "claude-opus-4-20250514"
 * but not "claude-opus-4-8". A key without a version, such as "claude-opus", covers
 * every version that has no entry of its own.
 *
 * With `exact`, a key also has to cover the whole variant: "o1" matches "o1-2024-12-17"
 * and "openai/o1", but not "o1-pro".
 */
export function lookupByModelId<T>(
  table: Record<string, T>,
  model: string,
  { exact = false }: { exact?: boolean } = {},
): T | undefined {
  // OpenRouter writes "claude-opus-4.8" where Anthropic writes "claude-opus-4-8".
  const id = model.includes('claude') ? model.replaceAll('.', '-') : model
  let best: string | undefined
  for (const key of Object.keys(table)) {
    if (!matchesModelId(id, key) || key.length <= (best?.length ?? 0)) continue
    if (exact && !SAME_VARIANT.test(id.slice(id.indexOf(key) + key.length))) continue
    best = key
  }
  return best === undefined ? undefined : table[best]
}

/** What may follow a key without making it another model: dates, revisions and release stages. */
const SAME_VARIANT = /^(?:-(?:\d+|latest|preview|exp|chat))*(?::thinking)?$/

function matchesModelId(id: string, key: string): boolean {
  const start = id.indexOf(key)
  if (start === -1) return false
  const continuesVersion = /\d$/.test(key) && /^(?:\d|\.\d|-\d(?!\d))/.test(id.slice(start + key.length))
  return !continuesVersion
}

/** Version in a GPT or Gemini model ID, or 0 when it has none. */
function modelVersion(id: string): number {
  return Number(/(?:gpt|gemini)-(\d+(?:\.\d+)?)/.exec(id)?.[1] ?? 0)
}

/**
 * Sort model IDs newest version first. Within one version, IDs that contain an
 * earlier entry of `preferred` come first.
 */
export function compareNewestFirst(a: string, b: string, preferred: readonly string[]): number {
  const rank = (id: string) => {
    const index = preferred.findIndex(part => id.includes(part))
    return index === -1 ? preferred.length : index
  }
  return modelVersion(b) - modelVersion(a) || rank(a) - rank(b)
}
