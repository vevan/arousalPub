import {
  readApiKeysDocument,
  type ApiKeyEntry,
} from './api-keys-file.js'
import {
  readApiSettingsFromFile,
  type ApiPreset,
} from './api-settings-file.js'
import { resolveUpstreamUrlPolicy } from './config.js'
import { resolveChatApiConfigId } from './feature-binding-resolve.js'
import {
  assertUpstreamBaseUrlAllowed,
  UpstreamUrlBlockedError,
} from './upstream-url-guard.js'

const DEFAULT_BASE = 'https://api.openai.com/v1'

export class ApiCredentialError extends Error {
  constructor(public readonly code: string) {
    super(code)
  }
}

export function isApiCredentialError(e: unknown): e is ApiCredentialError {
  return e instanceof ApiCredentialError
}

export function normalizeChatBaseUrl(raw: string | undefined): string {
  const s = (raw ?? DEFAULT_BASE).trim().replace(/\/+$/, '')
  const base = s || DEFAULT_BASE
  try {
    assertUpstreamBaseUrlAllowed(base, resolveUpstreamUrlPolicy())
  } catch (e) {
    if (e instanceof UpstreamUrlBlockedError) {
      throw new ApiCredentialError(e.code)
    }
    throw e
  }
  return base
}

export async function resolveKeyFromKeychain(keyId: string): Promise<string> {
  const doc = await readApiKeysDocument()
  const hit = doc?.keys.find((k) => k.id === keyId)
  const key = hit?.key?.trim() ?? ''
  if (!hit || !key) {
    throw new ApiCredentialError('api_key_ref_invalid')
  }
  return key
}

/** 缺省开启：仅显式 `false` 关闭 API Key 认证 */
export function isApiKeyAuthEnabled(flag: unknown): boolean {
  return flag !== false
}

export async function resolveApiKeyFromPreset(preset: ApiPreset): Promise<string> {
  const keyId = preset.apiKeyId?.trim()
  if (keyId) {
    return resolveKeyFromKeychain(keyId)
  }
  return preset.apiKey?.trim() ?? ''
}

/** 开启认证时必须解析出非空 Key；关闭时返回空串且不读密钥库 */
export async function requireApiKeyIfAuthEnabled(opts: {
  useApiKeyAuth?: boolean
  apiKey?: string | null
  apiKeyId?: string | null
}): Promise<string> {
  if (!isApiKeyAuthEnabled(opts.useApiKeyAuth)) return ''
  const keyId = opts.apiKeyId?.trim()
  if (keyId) {
    return resolveKeyFromKeychain(keyId)
  }
  const key = opts.apiKey?.trim() ?? ''
  if (!key) {
    throw new ApiCredentialError('api_key_auth_required')
  }
  return key
}

export async function isApiKeyConfiguredForPreset(
  preset: ApiPreset,
): Promise<boolean> {
  try {
    const key = await resolveApiKeyFromPreset(preset)
    return key.length > 0
  } catch (e) {
    if (e instanceof ApiCredentialError && e.code === 'api_key_ref_invalid') {
      return false
    }
    throw e
  }
}

export function isApiKeyConfiguredForEntry(entry: ApiKeyEntry): boolean {
  return Boolean(entry.key?.trim())
}

export interface ResolveChatCredentialsInput {
  apiPresetId?: string | null
  apiKeyId?: string | null
  /** 连接面板未保存的草稿 Key（仅当次请求；优先于 keychain/预设磁盘 Key） */
  apiKey?: string | null
  baseUrl?: string | null
  /** 未保存表单覆盖；缺省用预设上的开关 */
  useApiKeyAuth?: boolean
}

/** 仅当 source 自身带 apiKeyId（含 null）时写入，避免 { apiKeyId: undefined } 被当成显式清空 */
export function credentialInputFromBody(
  source: ResolveChatCredentialsInput,
): ResolveChatCredentialsInput {
  const input: ResolveChatCredentialsInput = {
    apiPresetId: source.apiPresetId,
    apiKey: source.apiKey,
    baseUrl: source.baseUrl,
  }
  if (Object.prototype.hasOwnProperty.call(source, 'apiKeyId')) {
    input.apiKeyId = source.apiKeyId
  }
  if (Object.prototype.hasOwnProperty.call(source, 'useApiKeyAuth')) {
    input.useApiKeyAuth = source.useApiKeyAuth
  }
  return input
}

export interface ResolvedChatCredentials {
  baseUrl: string
  apiKey: string
  preset: ApiPreset | null
  presetId: string | null
}

/** 对话 / 拉模型：按 preset + keychain 读盘解析 Authorization */
export async function resolveChatCredentials(
  input: ResolveChatCredentialsInput,
): Promise<ResolvedChatCredentials> {
  const settings = await readApiSettingsFromFile()
  if (!settings) {
    throw new ApiCredentialError('api_credential_not_configured')
  }

  const resolvedChat = resolveChatApiConfigId(settings)
  const presetId = (
    input.apiPresetId?.trim() ||
    resolvedChat?.apiConfigId ||
    settings.activePresetId ||
    ''
  ).trim()
  const preset = settings.presets.find((p) => p.id === presetId) ?? null
  if (!preset) {
    throw new ApiCredentialError('api_preset_not_found')
  }

  const authOn = Object.prototype.hasOwnProperty.call(input, 'useApiKeyAuth')
    ? isApiKeyAuthEnabled(input.useApiKeyAuth)
    : isApiKeyAuthEnabled(preset.useApiKeyAuth)

  let apiKey = ''
  if (authOn) {
    const draftKey = input.apiKey?.trim()
    const hasApiKeyIdOverride = Object.prototype.hasOwnProperty.call(
      input,
      'apiKeyId',
    )
    const overrideKeyId = hasApiKeyIdOverride
      ? input.apiKeyId?.trim() || ''
      : ''
    if (draftKey) {
      apiKey = draftKey
    } else if (hasApiKeyIdOverride) {
      if (overrideKeyId) {
        apiKey = await resolveKeyFromKeychain(overrideKeyId)
      } else if (preset) {
        apiKey = preset.apiKey?.trim() ?? ''
      }
    } else if (preset) {
      apiKey = await resolveApiKeyFromPreset(preset)
    }
    if (!apiKey) {
      throw new ApiCredentialError('api_key_auth_required')
    }
  }

  const baseUrl = normalizeChatBaseUrl(
    input.baseUrl?.trim() || preset?.baseUrl?.trim() || undefined,
  )

  return {
    baseUrl,
    apiKey,
    preset,
    presetId: preset?.id ?? (presetId || null),
  }
}

/** 有 Key 才带 Bearer；关闭认证或空 Key 时不写 Authorization */
export function upstreamAuthHeaders(apiKey: string): Record<string, string> {
  const key = apiKey.trim()
  return key ? { Authorization: `Bearer ${key}` } : {}
}
