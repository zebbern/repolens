import { createOpenAI } from '@ai-sdk/openai'
import { createGoogleGenerativeAI } from '@ai-sdk/google'
import { createAnthropic } from '@ai-sdk/anthropic'
import { lookupByModelId } from './model-lookup'

export type AIProvider = 'openai' | 'google' | 'anthropic' | 'openrouter'

/**
 * Create a provider-specific AI model instance.
 * Centralises the switch logic shared by chat and docs routes.
 */
export function createAIModel(provider: AIProvider, model: string, apiKey: string) {
  switch (provider) {
    case 'openai':
      return createOpenAI({ apiKey })(model)
    case 'google':
      return createGoogleGenerativeAI({ apiKey })(model)
    case 'anthropic':
      return createAnthropic({ apiKey })(model)
    case 'openrouter':
      return createOpenAI({ apiKey, baseURL: 'https://openrouter.ai/api/v1' })(model)
    default:
      throw new Error(`Unsupported provider: ${provider}`)
  }
}

const DEFAULT_CONTEXT_WINDOW = 128_000

/**
 * Context windows in tokens, for models whose provider does not report one (OpenAI)
 * or when the caller has only a model ID. See `lookupByModelId` for how keys match.
 */
const MODEL_CONTEXT_WINDOWS: Record<string, number> = {
  // OpenAI
  'gpt-6': 1_050_000,
  'gpt-6.': 1_050_000,
  'gpt-5.6': 1_050_000,
  'gpt-5.5': 1_050_000,
  'gpt-5.4': 1_050_000,
  'gpt-5.4-mini': 400_000,
  'gpt-5.4-nano': 400_000,
  'gpt-5.2': 400_000,
  'gpt-5.1': 400_000,
  'gpt-5': 400_000,
  'gpt-4.1': 1_047_576,
  'gpt-4o': 128_000,
  'gpt-4-turbo': 128_000,
  'gpt-4': 8_192,
  'gpt-3.5-turbo': 16_385,
  'o1': 200_000,
  'o1-mini': 128_000,
  'o3-mini': 200_000,
  // Anthropic: 1M from the 4.6 generation on, except Haiku 4.5
  'claude-fable': 1_000_000,
  'claude-mythos': 1_000_000,
  'claude-opus': 1_000_000,
  'claude-opus-4-5': 200_000,
  'claude-opus-4-1': 200_000,
  'claude-opus-4': 200_000,
  'claude-sonnet': 1_000_000,
  'claude-sonnet-4-5': 200_000,
  'claude-sonnet-4': 200_000,
  'claude-haiku': 1_000_000,
  'claude-haiku-4-5': 200_000,
  'claude-3-': 200_000,
  // Google
  'gemini-': 1_048_576,
  'gemini-1.5-pro': 2_097_152,
}

/**
 * Context window of a model in tokens. `reported` is the size the provider's model
 * list gave (`ProviderModel.contextLength`) and wins over the built-in table.
 */
export function getModelContextWindow(model: string, reported?: number): number {
  if (reported !== undefined && Number.isInteger(reported) && reported > 0) return reported
  return lookupByModelId(MODEL_CONTEXT_WINDOWS, model) ?? DEFAULT_CONTEXT_WINDOW
}

/**
 * Largest structural index to send. Every tool call sends the index again and users
 * pay for each copy, so it stops growing long before a 1M-token window is full.
 */
const MAX_INDEX_BYTES = 200_000

/**
 * Structural index size for a model: 15% of context windows up to 200K tokens, 10% of
 * larger ones, up to `MAX_INDEX_BYTES`.
 *
 * Intended for client-side callers that build the structural index before
 * sending it to the server. The server receives the already-built index
 * and cannot resize it.
 */
export function getMaxIndexBytesForModel(model: string, reported?: number): number {
  const contextTokens = getModelContextWindow(model, reported)
  const percentage = contextTokens <= 200_000 ? 0.15 : 0.10
  return Math.min(Math.floor(contextTokens * 4 * percentage), MAX_INDEX_BYTES)
}
