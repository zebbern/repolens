import { createAgentUIStreamResponse, smoothStream, consumeStream } from 'ai'
import * as z from 'zod'
import { apiError } from '@/lib/api/error'
import { admitAgentTurn, AGENT_REQUEST_LIMIT } from '@/lib/api/agent-request'
import { applyRateLimit } from '@/lib/api/rate-limit'
import { repoLensAgent } from '@/lib/ai/agent'
import { CONTEXT_WINDOW_SCHEMA } from '@/lib/ai/agent/options'
import { AGENT_ROUTE_TOOLS } from '@/lib/ai/agent/route-tools'
import { SKILL_ID_SCHEMA } from '@/lib/ai/skills/types'
import { aiRequestSchemaError, readBoundedAIRequest } from '@/lib/api/ai-request'
import { AI_REQUEST_LIMITS } from '@/lib/api/ai-request-limits'
import type { NextRequest } from 'next/server'

export const maxDuration = 120

const changelogRequestSchema = z.object({
  messages: z.unknown(),
  provider: z.enum(['openai', 'google', 'anthropic', 'openrouter']),
  model: z.string().min(1).max(100).regex(/^[a-zA-Z0-9][a-zA-Z0-9_.:/-]*$/),
  apiKey: z.string().min(1).max(500),
  contextWindow: CONTEXT_WINDOW_SCHEMA.optional(),
  changelogType: z.enum(['conventional', 'release-notes', 'keep-a-changelog', 'custom']),
  repoContext: z.object({
    name: z.string().trim().min(1).max(256),
    description: z.string().max(2_000),
    structure: z.string().max(AI_REQUEST_LIMITS.structureChars),
  }),
  structuralIndex: z.string().max(500_000).optional(),
  fromRef: z.string().trim().min(1).max(256),
  toRef: z.string().trim().min(1).max(256),
  commitData: z.string().max(500_000),
  maxSteps: z.number().int().min(10).max(80).optional(),
  activeSkills: z.array(SKILL_ID_SCHEMA).max(10).optional(),
})

export async function POST(req: NextRequest) {
  const rateLimited = applyRateLimit(req, { bucket: '/api/changelog/generate', ...AGENT_REQUEST_LIMIT })
  if (rateLimited) return rateLimited

  const raw = await readBoundedAIRequest(req)
  if (!raw.success) return raw.response

  try {
    const parsed = changelogRequestSchema.safeParse(raw.data)
    if (!parsed.success) {
      return aiRequestSchemaError(parsed.error)
    }

    const { messages: rawMessages, ...rest } = parsed.data
    const admitted = await admitAgentTurn(req, '/api/changelog/generate', rawMessages, AGENT_ROUTE_TOOLS.changelog)
    if (!admitted.success) return admitted.response
    const { messages, turn } = admitted.data

    const options = {
      mode: 'changelog' as const,
      ...rest,
      turn,
    }

    return await createAgentUIStreamResponse({
      agent: repoLensAgent,
      uiMessages: messages,
      options,
      // UIMessage[] doesn't match the generic TOOLS-dependent message type
      originalMessages: messages as never[],
      abortSignal: req.signal,
      experimental_transform: smoothStream({ delayInMs: 10 }),
      consumeSseStream: consumeStream,
      onStepFinish: ({ stepNumber, usage, toolCalls }) => {
        console.log(
          `[AI] Step ${stepNumber}: ${toolCalls?.length ?? 0} tool calls, ${usage?.totalTokens ?? 0} tokens`,
        )
      },
      messageMetadata: ({ part }) => {
        if (part.type === 'finish') {
          return {
            usage: {
              inputTokens: part.totalUsage.inputTokens ?? 0,
              outputTokens: part.totalUsage.outputTokens ?? 0,
              totalTokens: part.totalUsage.totalTokens ?? 0,
            },
          }
        }
      },
    })
  } catch (error) {
    console.error('Changelog API error:', error instanceof Error ? error.message : 'Unknown error')
    return apiError(
      'CHANGELOG_ERROR',
      'An unexpected error occurred',
      500,
    )
  }
}
