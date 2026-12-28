import type { ResolvedEmbeddingCredentials } from './embedding-credential-resolve.js'
import { embeddingIndexMatchesProvider } from './embedding-profile.js'
import {
  hybridFtsSpecsMatch,
  type HybridFtsSettings,
} from './hybrid-fts-settings.js'

export interface ConversationMemoryIndexStamp {
  memoryEmbeddingProfile?: string | null
  memoryEmbeddingModel?: string | null
  memoryEmbeddingDimensions?: number | null
  memoryHybridFtsProfile?: string | null
}

function hasText(value: string | null | undefined): boolean {
  return typeof value === 'string' && value.trim().length > 0
}

/** 会话是否已写下 embedding 身份（模型或 profile）。新会话两者皆空。 */
export function conversationHasMemoryEmbeddingIdentity(
  index: ConversationMemoryIndexStamp | null | undefined,
): boolean {
  return (
    hasText(index?.memoryEmbeddingProfile) || hasText(index?.memoryEmbeddingModel)
  )
}

/**
 * 增量写入 / 召回是否允许使用当前 Hybrid FTS。
 * 新会话尚无 embedding 身份且无 FTS 戳记：允许按当前配置建表。
 * 已有身份但缺 FTS 戳记：仍走空戳记启发式（视为 zh-ngram）。
 * 已有戳记：必须与当前生效规格一致。
 */
export function conversationMemoryHybridFtsAllowsUse(
  index: ConversationMemoryIndexStamp | null | undefined,
  effective: HybridFtsSettings,
): boolean {
  const stored = index?.memoryHybridFtsProfile
  if (!hasText(stored) && !conversationHasMemoryEmbeddingIdentity(index)) {
    return true
  }
  return hybridFtsSpecsMatch(stored, effective)
}

/**
 * 召回是否允许。新会话尚未写入 embedding 身份时不因空戳记整段跳过。
 * 已有身份且与当前 provider 不一致时仍拒绝。
 */
export function conversationMemoryIndexAllowsRecall(
  index: ConversationMemoryIndexStamp | null | undefined,
  provider: ResolvedEmbeddingCredentials,
  effectiveHybridFts: HybridFtsSettings,
): boolean {
  if (!index) return false
  if (
    conversationHasMemoryEmbeddingIdentity(index) &&
    !embeddingIndexMatchesProvider(
      {
        embeddingProfile: index.memoryEmbeddingProfile,
        embeddingModel: index.memoryEmbeddingModel,
        embeddingDimensions: index.memoryEmbeddingDimensions,
      },
      provider,
    )
  ) {
    return false
  }
  return conversationMemoryHybridFtsAllowsUse(index, effectiveHybridFts)
}
