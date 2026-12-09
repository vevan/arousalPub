import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { modelIdMatchesFilter } from '../../src/utils/model-id-filter.js'

describe('modelIdMatchesFilter', () => {
  it('matches multi-token query as unordered substrings', () => {
    assert.equal(
      modelIdMatchesFilter(
        'deepseek/deepseek-v4-flash-latest',
        'deep flash',
      ),
      true,
    )
    assert.equal(
      modelIdMatchesFilter(
        'deepseek/deepseek-v4-flash-latest',
        'flash deep',
      ),
      true,
    )
  })

  it('rejects when a token is missing', () => {
    assert.equal(
      modelIdMatchesFilter('deepseek/deepseek-v4-flash-latest', 'deep opus'),
      false,
    )
  })

  it('treats empty / whitespace query as match-all', () => {
    assert.equal(modelIdMatchesFilter('anything', ''), true)
    assert.equal(modelIdMatchesFilter('anything', '   '), true)
  })

  it('is case-insensitive', () => {
    assert.equal(
      modelIdMatchesFilter('DeepSeek/DeepSeek-V4-Flash', 'DEEP FLASH'),
      true,
    )
  })
})
