import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  ensureHybridFtsIndex,
  ftsIndexOptionsForProfile,
  chineseFtsIndexOptions,
  hybridRelevanceScore,
  toLanceFtsConfig,
} from '../src/lance-hybrid-search.js'
import { formatHybridFtsSpec } from '../src/hybrid-fts-settings.js'

describe('ensureHybridFtsIndex signature', () => {
  it('requires userId as the fifth argument', () => {
    assert.equal(ensureHybridFtsIndex.length, 5)
  })
})

describe('toLanceFtsConfig', () => {
  it('includes jieba/default for zh-jieba profile', () => {
    const cfg = toLanceFtsConfig('zh-jieba')
    assert.equal(cfg.baseTokenizer, 'jieba/default')
  })

  it('maps lindera settings to lindera/{kind}', () => {
    const cfg = toLanceFtsConfig({ profile: 'lindera', dictVariant: 'ko-dic' })
    assert.equal(cfg.baseTokenizer, 'lindera/ko-dic')
  })

  it('defaults lindera dict to ipadic', () => {
    const cfg = toLanceFtsConfig({ profile: 'lindera' })
    assert.equal(cfg.baseTokenizer, 'lindera/ipadic')
  })

  it('maps ICU to the dictionary-free ICU tokenizer', () => {
    const cfg = toLanceFtsConfig('icu')
    assert.equal(cfg.baseTokenizer, 'icu')
    assert.equal(cfg.withPosition, true)
    assert.equal(cfg.stem, false)
    assert.equal(cfg.removeStopWords, false)
  })

  it('matches ftsIndexOptionsForProfile for zh-ngram', () => {
    assert.deepEqual(toLanceFtsConfig('zh-ngram'), ftsIndexOptionsForProfile('zh-ngram'))
    assert.equal(toLanceFtsConfig('zh-ngram').withPosition, false)
  })
})

describe('ftsIndexOptionsForProfile', () => {
  it('keeps withPosition for the English tokenizer', () => {
    const opts = ftsIndexOptionsForProfile('en')
    assert.equal(opts.baseTokenizer, 'simple')
    assert.equal(opts.withPosition, true)
  })

  it('uses ngram tokenizer for zh-ngram', () => {
    const opts = ftsIndexOptionsForProfile('zh-ngram')
    assert.equal(opts.baseTokenizer, 'ngram')
    assert.equal(opts.withPosition, false)
    assert.equal(opts.stem, false)
  })

  it('uses jieba/default for zh-jieba', () => {
    const opts = ftsIndexOptionsForProfile('zh-jieba')
    assert.equal(opts.baseTokenizer, 'jieba/default')
    assert.equal(opts.withPosition, true)
  })

  it('uses lindera/ipadic by default for lindera', () => {
    const opts = ftsIndexOptionsForProfile('lindera')
    assert.equal(opts.baseTokenizer, 'lindera/ipadic')
    assert.equal(opts.withPosition, true)
  })

  it('uses ICU without dictionary-dependent options', () => {
    const opts = ftsIndexOptionsForProfile('icu')
    assert.equal(opts.baseTokenizer, 'icu')
    assert.equal(opts.withPosition, true)
    assert.equal(opts.stem, false)
    assert.equal(opts.removeStopWords, false)
    assert.equal(opts.lowercase, false)
    assert.equal(opts.asciiFolding, false)
  })
})

describe('chineseFtsIndexOptions', () => {
  it('matches zh-ngram profile', () => {
    assert.deepEqual(chineseFtsIndexOptions(), ftsIndexOptionsForProfile('zh-ngram'))
  })
})

describe('formatHybridFtsSpec', () => {
  it('includes dict variant for jieba', () => {
    assert.equal(
      formatHybridFtsSpec({ profile: 'zh-jieba', dictVariant: 'big' }),
      'zh-jieba:big',
    )
  })

  it('includes lindera dict kind', () => {
    assert.equal(
      formatHybridFtsSpec({ profile: 'lindera', dictVariant: 'unidic' }),
      'lindera:unidic',
    )
  })

  it('formats ICU as a profile-only spec', () => {
    assert.equal(
      formatHybridFtsSpec({ profile: 'icu', dictVariant: null }),
      'icu',
    )
  })
})

describe('hybridRelevanceScore', () => {
  it('prefers RRF score when present', () => {
    assert.equal(
      hybridRelevanceScore({ _relevance_score: 0.5, _distance: 0.1 }),
      0.5,
    )
  })
})

describe('hybridScoreKind', () => {
  it('detects RRF vs vector fallback', async () => {
    const { hybridScoreKind } = await import('../src/lance-hybrid-search.js')
    assert.equal(hybridScoreKind({ _relevance_score: 0.03 }), 'rrf')
    assert.equal(hybridScoreKind({ _distance: 1.1 }), 'vector_fallback')
  })
})
