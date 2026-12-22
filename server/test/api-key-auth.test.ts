import assert from 'node:assert/strict'
import { mkdir, rm } from 'node:fs/promises'
import path from 'node:path'
import { after, before, describe, it } from 'node:test'
import {
  ApiCredentialError,
  isApiKeyAuthEnabled,
  requireApiKeyIfAuthEnabled,
  resolveChatCredentials,
} from '../src/api-credential-resolve.js'
import {
  mergeEmbeddingApiPatch,
  normalizeEmbeddingApiSettings,
} from '../src/embedding-api-settings.js'
import {
  readStoredEmbeddingApiKey,
  resolveApiKeyFromEmbeddingSettings,
  resolveEmbeddingApiCredentialsFrom,
} from '../src/embedding-credential-resolve.js'
import { sanitizeEmbeddingApiForGet } from '../src/embedding-api-sanitize.js'
import { mergeApiSettingsPut } from '../src/api-settings-sanitize.js'
import { writeApiSettingsToFile, type ApiPreset } from '../src/api-settings-file.js'
import { runRequestUserAsync } from '../src/user-context.js'

const TEST_USER = 'b0000003'

function makePreset(partial: Partial<ApiPreset> & Pick<ApiPreset, 'id'>): ApiPreset {
  return {
    alias: partial.alias ?? partial.id,
    baseUrl: 'https://api.example/v1',
    apiKey: '',
    model: 'test-model',
    contextLength: 8000,
    maxTokens: 1000,
    stream: true,
    temperature: 0.7,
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
    showReasoningChain: false,
    requestReasoningChain: false,
    streamIncludeUsage: true,
    apiKeyId: null,
    useApiKeyAuth: true,
    ...partial,
  }
}

describe('api key auth switch', () => {
  it('defaults missing flag to enabled', () => {
    assert.equal(isApiKeyAuthEnabled(undefined), true)
    assert.equal(isApiKeyAuthEnabled(true), true)
    assert.equal(isApiKeyAuthEnabled(false), false)
  })

  it('returns empty key when auth is off even if a key is stored', async () => {
    const key = await requireApiKeyIfAuthEnabled({
      useApiKeyAuth: false,
      apiKey: 'sk-kept',
    })
    assert.equal(key, '')
  })

  it('requires a key when auth is on', async () => {
    await assert.rejects(
      () => requireApiKeyIfAuthEnabled({ useApiKeyAuth: true, apiKey: '' }),
      (e: unknown) =>
        e instanceof ApiCredentialError && e.code === 'api_key_auth_required',
    )
    const key = await requireApiKeyIfAuthEnabled({
      useApiKeyAuth: true,
      apiKey: 'sk-live',
    })
    assert.equal(key, 'sk-live')
  })

  it('defaults embedding useApiKeyAuth to true', () => {
    assert.equal(normalizeEmbeddingApiSettings({}).useApiKeyAuth, true)
    assert.equal(
      normalizeEmbeddingApiSettings({ useApiKeyAuth: false }).useApiKeyAuth,
      false,
    )
  })

  it('keeps stored embedding key when auth is turned off', () => {
    const saved = normalizeEmbeddingApiSettings({
      apiKey: 'sk-embed',
      useApiKeyAuth: true,
    })
    const merged = mergeEmbeddingApiPatch(saved, {
      useApiKeyAuth: false,
      apiKey: '',
    })
    assert.equal(merged.apiKey, 'sk-embed')
    assert.equal(merged.useApiKeyAuth, false)
  })

  it('reports embedding keyConfigured from the stored key even if auth is off', async () => {
    const settings = normalizeEmbeddingApiSettings({
      apiKey: 'sk-embed',
      useApiKeyAuth: false,
    })
    assert.equal(await readStoredEmbeddingApiKey(settings), 'sk-embed')
    assert.equal(await resolveApiKeyFromEmbeddingSettings(settings), '')
    const pub = await sanitizeEmbeddingApiForGet(settings)
    assert.equal(pub.keyConfigured, true)
    assert.equal('apiKey' in pub, false)
  })

  it('rejects embedding resolve when auth is on and key is empty', async () => {
    await assert.rejects(
      () =>
        resolveEmbeddingApiCredentialsFrom({
          provider: 'openai_compatible',
          apiKey: '',
          apiKeyId: null,
          useApiKeyAuth: true,
        }),
      (e: unknown) =>
        e instanceof ApiCredentialError && e.code === 'api_key_auth_required',
    )
  })

  it('resolves embedding without a key when auth is off', async () => {
    const creds = await resolveEmbeddingApiCredentialsFrom({
      provider: 'openai_compatible',
      apiKey: 'sk-kept',
      useApiKeyAuth: false,
    })
    assert.equal(creds.provider, 'openai_compatible')
    if (creds.provider === 'openai_compatible') {
      assert.equal(creds.apiKey, '')
    }
  })
})

describe('api key auth settings merge', () => {
  let prevDataDir: string | undefined
  let prevDek: string | undefined
  let tmp = ''

  before(async () => {
    prevDataDir = process.env.DATA_DIR
    prevDek = process.env.DATA_ENCRYPTION_KEY
    tmp = path.join(process.cwd(), '.tmp', 'api-key-auth-merge')
    await rm(tmp, { recursive: true, force: true })
    process.env.DATA_DIR = tmp
    process.env.DATA_ENCRYPTION_KEY =
      '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef'
    await mkdir(path.join(tmp, TEST_USER), { recursive: true })
    await runRequestUserAsync(TEST_USER, async () => {
      await writeApiSettingsToFile({
        version: 1,
        savedAt: new Date().toISOString(),
        activePresetId: 'preset-a',
        presets: [
          makePreset({
            id: 'preset-a',
            apiKey: 'sk-saved',
            useApiKeyAuth: true,
          }),
        ],
      })
    })
  })

  after(async () => {
    if (prevDataDir === undefined) delete process.env.DATA_DIR
    else process.env.DATA_DIR = prevDataDir
    if (prevDek === undefined) delete process.env.DATA_ENCRYPTION_KEY
    else process.env.DATA_ENCRYPTION_KEY = prevDek
    await rm(tmp, { recursive: true, force: true })
  })

  it('keeps the stored chat key when saving with auth off and an empty key', async () => {
    await runRequestUserAsync(TEST_USER, async () => {
      const doc = await mergeApiSettingsPut({
        activePresetId: 'preset-a',
        presets: [
          makePreset({
            id: 'preset-a',
            apiKey: '',
            useApiKeyAuth: false,
          }),
        ],
      })
      assert.equal(doc.presets[0]!.apiKey, 'sk-saved')
      assert.equal(doc.presets[0]!.useApiKeyAuth, false)
    })
  })

  it('reports a missing preset instead of a missing key', async () => {
    await runRequestUserAsync(TEST_USER, async () => {
      await assert.rejects(
        () => resolveChatCredentials({ apiPresetId: 'missing1' }),
        (e: unknown) =>
          e instanceof ApiCredentialError && e.code === 'api_preset_not_found',
      )
    })
  })

  it('rejects saving a preset with auth on and no key', async () => {
    await runRequestUserAsync(TEST_USER, async () => {
      await assert.rejects(
        () =>
          mergeApiSettingsPut({
            activePresetId: 'preset-a',
            presets: [
              makePreset({
                id: 'preset-a',
                apiKey: '',
                useApiKeyAuth: true,
              }),
            ],
          }),
        (e: unknown) =>
          e instanceof ApiCredentialError && e.code === 'api_key_auth_required',
      )
    })
  })
})
