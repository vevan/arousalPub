import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import type { ResolvedEmbeddingCredentials } from '../src/embedding-credential-resolve.js'
import {
  conversationMemoryHybridFtsAllowsUse,
  conversationMemoryIndexAllowsRecall,
} from '../src/memory-index-ready.js'

const jieba = { profile: 'zh-jieba' as const, dictVariant: 'default' as const }
const ngram = { profile: 'zh-ngram' as const, dictVariant: null }

const provider: ResolvedEmbeddingCredentials = {
  provider: 'openai_compatible',
  baseUrl: 'https://example.com/v1',
  apiKey: 'x',
  embeddingProfile: 'openai:text-embedding-3-small',
  embeddingModel: 'text-embedding-3-small',
  embeddingDimensions: 1536,
}

describe('conversationMemoryHybridFtsAllowsUse', () => {
  it('allows incremental write when a new conversation has no stamps', () => {
    assert.equal(conversationMemoryHybridFtsAllowsUse({}, jieba), true)
    assert.equal(
      conversationMemoryHybridFtsAllowsUse(
        {
          memoryEmbeddingProfile: null,
          memoryEmbeddingModel: null,
          memoryHybridFtsProfile: null,
        },
        jieba,
      ),
      true,
    )
  })

  it('keeps the empty-stamp heuristic once embedding identity exists', () => {
    const indexed = {
      memoryEmbeddingProfile: provider.embeddingProfile,
      memoryEmbeddingModel: provider.embeddingModel,
    }
    assert.equal(conversationMemoryHybridFtsAllowsUse(indexed, jieba), false)
    assert.equal(conversationMemoryHybridFtsAllowsUse(indexed, ngram), true)
  })

  it('rejects a stored FTS stamp that does not match current settings', () => {
    assert.equal(
      conversationMemoryHybridFtsAllowsUse(
        { memoryHybridFtsProfile: 'zh-ngram' },
        jieba,
      ),
      false,
    )
  })

  it('accepts a stored FTS stamp that matches current settings', () => {
    assert.equal(
      conversationMemoryHybridFtsAllowsUse(
        { memoryHybridFtsProfile: 'zh-jieba:default' },
        jieba,
      ),
      true,
    )
  })
})

describe('conversationMemoryIndexAllowsRecall', () => {
  it('allows recall on a new conversation with empty embedding and FTS stamps', () => {
    assert.equal(conversationMemoryIndexAllowsRecall({}, provider, jieba), true)
  })

  it('rejects recall when embedding identity exists and does not match', () => {
    assert.equal(
      conversationMemoryIndexAllowsRecall(
        {
          memoryEmbeddingProfile: 'other-profile',
          memoryEmbeddingModel: 'other-model',
          memoryHybridFtsProfile: 'zh-jieba:default',
        },
        provider,
        jieba,
      ),
      false,
    )
  })

  it('rejects recall when indexed identity exists but FTS stamp is missing under non-default settings', () => {
    assert.equal(
      conversationMemoryIndexAllowsRecall(
        {
          memoryEmbeddingProfile: provider.embeddingProfile,
          memoryEmbeddingModel: provider.embeddingModel,
          memoryEmbeddingDimensions: provider.embeddingDimensions,
        },
        provider,
        jieba,
      ),
      false,
    )
  })
})
