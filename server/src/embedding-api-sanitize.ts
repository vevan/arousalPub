import type { EmbeddingApiSettings } from './embedding-api-settings.js'
import { ApiCredentialError } from './api-credential-resolve.js'
import { readStoredEmbeddingApiKey } from './embedding-credential-resolve.js'

export type EmbeddingApiSettingsPublic = Omit<EmbeddingApiSettings, 'apiKey'> & {
  keyConfigured: boolean
}

export async function sanitizeEmbeddingApiForGet(
  settings: EmbeddingApiSettings,
): Promise<EmbeddingApiSettingsPublic> {
  const { apiKey: _omit, ...rest } = settings
  let key = ''
  if (settings.provider !== 'builtin') {
    try {
      key = await readStoredEmbeddingApiKey(settings)
    } catch (e) {
      if (!(e instanceof ApiCredentialError && e.code === 'api_key_ref_invalid')) {
        throw e
      }
    }
  }
  return {
    ...rest,
    keyConfigured: key.length > 0,
  }
}
