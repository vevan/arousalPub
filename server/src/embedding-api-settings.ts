/** Embedding Provider（与对话 chat API 分离，存 user-preferences.json） */

export type EmbeddingProvider = 'openai_compatible' | 'builtin'

export interface EmbeddingApiSettings {
  /** 旧数据缺省为 openai_compatible */
  provider: EmbeddingProvider
  baseUrl: string
  /** 内联密钥；与 apiKeyId 二选一 */
  apiKey: string
  /** 引用 api-keys.json 条目 id */
  apiKeyId?: string | null
  /** 缺省视为 true：开启后必须有可用 Key，出站才带 Authorization */
  useApiKeyAuth?: boolean
  embeddingModel: string
  /**
   * OpenAI 兼容 `dimensions`；null 表示不传（使用模型默认输出维度）。
   */
  embeddingDimensions: number | null
}

export const EMBEDDING_API_SETTINGS_DEFAULTS: EmbeddingApiSettings = {
  provider: 'openai_compatible',
  baseUrl: 'https://api.openai.com/v1',
  apiKey: '',
  apiKeyId: null,
  useApiKeyAuth: true,
  embeddingModel: 'text-embedding-3-small',
  embeddingDimensions: null,
}

export function normalizeEmbeddingDimensions(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null
  const n =
    typeof value === 'number'
      ? value
      : Number.parseInt(typeof value === 'string' ? value : '', 10)
  if (!Number.isFinite(n) || n < 1) return null
  return Math.min(4096, Math.floor(n))
}

export function normalizeEmbeddingApiSettings(
  raw?: Partial<EmbeddingApiSettings> | null,
): EmbeddingApiSettings {
  const provider: EmbeddingProvider =
    raw?.provider === 'builtin' ? 'builtin' : 'openai_compatible'
  const baseUrl =
    typeof raw?.baseUrl === 'string' && raw.baseUrl.trim()
      ? raw.baseUrl.trim()
      : EMBEDDING_API_SETTINGS_DEFAULTS.baseUrl
  const apiKey = typeof raw?.apiKey === 'string' ? raw.apiKey : ''
  const apiKeyId =
    typeof raw?.apiKeyId === 'string' && raw.apiKeyId.trim()
      ? raw.apiKeyId.trim()
      : null
  const useApiKeyAuth = raw?.useApiKeyAuth !== false
  const embeddingModel =
    typeof raw?.embeddingModel === 'string' && raw.embeddingModel.trim()
      ? raw.embeddingModel.trim()
      : EMBEDDING_API_SETTINGS_DEFAULTS.embeddingModel
  const embeddingDimensions = Object.prototype.hasOwnProperty.call(
    raw ?? {},
    'embeddingDimensions',
  )
    ? normalizeEmbeddingDimensions(raw?.embeddingDimensions)
    : EMBEDDING_API_SETTINGS_DEFAULTS.embeddingDimensions
  return {
    provider,
    baseUrl,
    apiKey,
    apiKeyId,
    useApiKeyAuth,
    embeddingModel,
    embeddingDimensions,
  }
}

/** PATCH merge：省略 apiKey 时保留 saved 侧原值 */
export function mergeEmbeddingApiPatch(
  saved: EmbeddingApiSettings,
  patch: Partial<EmbeddingApiSettings>,
): EmbeddingApiSettings {
  const merged: EmbeddingApiSettings = {
    ...saved,
    ...patch,
  }
  if (!Object.prototype.hasOwnProperty.call(patch, 'apiKey')) {
    merged.apiKey = saved.apiKey
  }
  if (
    merged.useApiKeyAuth === false &&
    !(merged.apiKey ?? '').trim() &&
    (saved.apiKey ?? '').trim()
  ) {
    merged.apiKey = saved.apiKey
  }
  return merged
}
