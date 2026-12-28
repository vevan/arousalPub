import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  lorebookIsHybridFtsStale,
  normalizeClientBuiltHybridFtsSpec,
} from '../../src/utils/lorebook-hybrid-fts-status.js'

const jieba = { profile: 'zh-jieba' as const, dictVariant: 'default' as const }

const vectorEntry = {
  enabled: true,
  constant: false,
  triggerMode: 'vector' as const,
  title: 'xxx',
  content: '',
}

describe('lorebookIsHybridFtsStale', () => {
  it('does not treat a locally created lorebook without a server stamp as stale', () => {
    assert.equal(
      lorebookIsHybridFtsStale(
        { entries: [vectorEntry] },
        jieba,
      ),
      false,
    )
  })

  it('prompts rebuild when the server confirmed a missing stamp and vector entries exist', () => {
    assert.equal(
      lorebookIsHybridFtsStale(
        { entries: [vectorEntry], builtHybridFtsSpec: null },
        jieba,
      ),
      true,
    )
  })

  it('prompts rebuild when the built stamp differs from current settings', () => {
    assert.equal(
      lorebookIsHybridFtsStale(
        {
          entries: [vectorEntry],
          builtHybridFtsSpec: 'zh-ngram',
        },
        jieba,
      ),
      true,
    )
  })

  it('does not prompt rebuild when the built stamp matches current settings', () => {
    assert.equal(
      lorebookIsHybridFtsStale(
        {
          entries: [vectorEntry],
          builtHybridFtsSpec: 'zh-jieba:default',
        },
        jieba,
      ),
      false,
    )
  })

  it('does not prompt rebuild when there are no vector entries', () => {
    assert.equal(
      lorebookIsHybridFtsStale(
        {
          entries: [
            {
              enabled: true,
              constant: false,
              triggerMode: 'keyword',
              title: 'k',
              content: 'c',
            },
          ],
          builtHybridFtsSpec: null,
        },
        jieba,
      ),
      false,
    )
  })
})

describe('normalizeClientBuiltHybridFtsSpec', () => {
  it('keeps a missing stamp unset when the lorebook has no vector entries', () => {
    assert.equal(normalizeClientBuiltHybridFtsSpec(null, false), undefined)
    assert.equal(normalizeClientBuiltHybridFtsSpec('', false), undefined)
  })

  it('records a confirmed missing stamp once vector entries exist', () => {
    assert.equal(normalizeClientBuiltHybridFtsSpec(null, true), null)
  })

  it('drops an empty server stamp after a later local edit adds the first vector entry only when the stamp stayed unset', () => {
    assert.equal(
      lorebookIsHybridFtsStale(
        {
          entries: [vectorEntry],
          builtHybridFtsSpec: normalizeClientBuiltHybridFtsSpec(null, false),
        },
        jieba,
      ),
      false,
    )
  })

  it('keeps a real built stamp', () => {
    assert.equal(
      normalizeClientBuiltHybridFtsSpec('zh-jieba:default', true),
      'zh-jieba:default',
    )
  })
})
