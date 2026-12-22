import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  isEffectiveConversationChatReady,
  resolveEffectiveConversationChatDisplay,
} from '@/utils/conversation-chat-effective'

describe('conversation-chat-effective', () => {
  it('uses the conversation override preset and model when not inheriting', () => {
    const conn = {
      activePresetId: 'preset-a',
      presets: [
        {
          id: 'preset-a',
          alias: 'A',
          model: 'model-a',
          stream: true,
          showReasoningChain: false,
          requestReasoningChain: false,
          streamIncludeUsage: true,
          contextLength: 1000,
          maxTokens: 100,
          temperature: 0.5,
          topP: null,
          topK: null,
          dryMultiplier: null,
          dryBase: null,
          dryAllowedLength: null,
          dryPenaltyLastN: null,
          drySequenceBreakers: [],
          frequencyPenalty: null,
          presencePenalty: null,
          customParamsJson: '',
          keyConfigured: true,
          apiKeyId: null,
        },
        {
          id: 'preset-b',
          alias: 'B',
          model: 'model-b',
          stream: false,
          showReasoningChain: true,
          requestReasoningChain: false,
          streamIncludeUsage: true,
          contextLength: 2000,
          maxTokens: 200,
          temperature: 0.2,
          topP: null,
          topK: null,
          dryMultiplier: null,
          dryBase: null,
          dryAllowedLength: null,
          dryPenaltyLastN: null,
          drySequenceBreakers: [],
          frequencyPenalty: null,
          presencePenalty: null,
          customParamsJson: '',
          keyConfigured: true,
          apiKeyId: null,
        },
      ],
    }
    const conversationApi = {
      bindingFor: () => ({
        apiConfigId: 'preset-b',
        model: 'override-model',
        stream: false,
      }),
    }
    const effective = resolveEffectiveConversationChatDisplay(
      conn as never,
      conversationApi as never,
      'c1234567',
    )
    assert.equal(effective?.apiPresetId, 'preset-b')
    assert.equal(effective?.model, 'override-model')
    assert.equal(effective?.stream, false)
  })

  it('ignores inheritGlobal snapshot and uses the active preset', () => {
    const conn = {
      activePresetId: 'preset-a',
      presets: [
        {
          id: 'preset-a',
          alias: 'A',
          model: 'model-a',
          stream: true,
          showReasoningChain: false,
          requestReasoningChain: false,
          streamIncludeUsage: true,
          contextLength: 1000,
          maxTokens: 100,
          temperature: 0.5,
          topP: null,
          topK: null,
          dryMultiplier: null,
          dryBase: null,
          dryAllowedLength: null,
          dryPenaltyLastN: null,
          drySequenceBreakers: [],
          frequencyPenalty: null,
          presencePenalty: null,
          customParamsJson: '',
          keyConfigured: true,
          apiKeyId: null,
        },
      ],
    }
    const conversationApi = {
      bindingFor: () => ({
        inheritGlobal: true,
        apiConfigId: 'preset-a',
        model: 'saved-for-later',
      }),
    }
    const effective = resolveEffectiveConversationChatDisplay(
      conn as never,
      conversationApi as never,
      'c1234567',
    )
    assert.equal(effective?.model, 'model-a')
    assert.equal(effective?.stream, true)
  })

  it('requires a configured key when API key authentication is on', () => {
    const conn = {
      activePresetId: 'preset-a',
      presets: [
        {
          id: 'preset-a',
          alias: 'A',
          baseUrl: 'https://api.openai.com/v1',
          model: 'model-a',
          stream: true,
          showReasoningChain: false,
          requestReasoningChain: false,
          streamIncludeUsage: true,
          contextLength: 1000,
          maxTokens: 100,
          temperature: 0.5,
          topP: null,
          topK: null,
          dryMultiplier: null,
          dryBase: null,
          dryAllowedLength: null,
          dryPenaltyLastN: null,
          drySequenceBreakers: [],
          frequencyPenalty: null,
          presencePenalty: null,
          customParamsJson: '',
          keyConfigured: false,
          apiKeyId: null,
          useApiKeyAuth: true,
        },
      ],
    }
    const conversationApi = { bindingFor: () => null }
    assert.equal(
      isEffectiveConversationChatReady(
        conn as never,
        conversationApi as never,
        'c1234567',
      ),
      false,
    )
    conn.presets[0]!.useApiKeyAuth = false
    assert.equal(
      isEffectiveConversationChatReady(
        conn as never,
        conversationApi as never,
        'c1234567',
      ),
      true,
    )
  })
})
