import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  CHAT_LINE_HEIGHT_DEFAULT,
  CHAT_LINE_HEIGHT_MAX,
  CHAT_LINE_HEIGHT_MIN,
  normalizeChatLineHeight,
} from '../../src/utils/chat-display-settings.ts'

describe('normalizeChatLineHeight', () => {
  it('keeps the default body line height', () => {
    assert.equal(normalizeChatLineHeight(1.55), 1.55)
    assert.equal(normalizeChatLineHeight(undefined), CHAT_LINE_HEIGHT_DEFAULT)
    assert.equal(normalizeChatLineHeight(''), CHAT_LINE_HEIGHT_DEFAULT)
  })

  it('clamps to the slider range and rounds to two decimals', () => {
    assert.equal(normalizeChatLineHeight(1), CHAT_LINE_HEIGHT_MIN)
    assert.equal(normalizeChatLineHeight(9), CHAT_LINE_HEIGHT_MAX)
    assert.equal(normalizeChatLineHeight(1.555), 1.56)
    assert.equal(normalizeChatLineHeight('1.8'), 1.8)
  })
})
