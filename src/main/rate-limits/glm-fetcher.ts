import { net } from 'electron'
import type { GlmCodingPlanAccount } from '../../shared/global-settings-types'
import type {
  GlmAccountsUsage,
  GlmAccountUsage,
  ProviderRateLimits,
  RateLimitWindow
} from '../../shared/rate-limit-types'

const API_TIMEOUT_MS = 10_000

const SESSION_WINDOW_MINUTES = 300
const WEEKLY_WINDOW_MINUTES = 10080

const ZAI_BASE = 'https://api.z.ai'
const ZHIPU_BASE = 'https://open.bigmodel.cn'

// Why: the quota endpoint is undocumented, so it is read defensively. Window
// identity comes from `unit` only (3 = 5-hour, 6 = weekly); `percentage` is
// provided directly and may exceed 100. Observed limit types: CREDIT_LIMIT
// (2026-08 live) and TOKENS_LIMIT (community reports on token-metered plans).
const QUOTA_LIMIT_TYPES = new Set(['CREDIT_LIMIT', 'TOKENS_LIMIT'])
const UNIT_FIVE_HOUR = 3
const UNIT_WEEKLY = 6

type GlmQuotaLimit = {
  type?: unknown
  unit?: unknown
  percentage?: unknown
  nextResetTime?: unknown
}

type GlmQuotaResponse = {
  success?: unknown
  code?: unknown
  msg?: unknown
  data?: { limits?: unknown; level?: unknown }
}

function isQuotaLimitType(limit: GlmQuotaLimit): boolean {
  return typeof limit.type === 'string' && QUOTA_LIMIT_TYPES.has(limit.type)
}

function toRateLimitWindow(limit: GlmQuotaLimit, windowMinutes: number): RateLimitWindow | null {
  if (typeof limit.percentage !== 'number' || !Number.isFinite(limit.percentage)) {
    return null
  }
  const resetsAt =
    typeof limit.nextResetTime === 'number' && Number.isFinite(limit.nextResetTime)
      ? limit.nextResetTime
      : null
  return {
    usedPercent: Math.min(100, Math.max(0, limit.percentage)),
    windowMinutes,
    resetsAt,
    resetDescription: resetsAt ? formatResetTime(resetsAt) : null
  }
}

function formatResetTime(ts: number): string | null {
  const date = new Date(ts)
  if (Number.isNaN(date.getTime())) {
    return null
  }
  const isToday = date.toDateString() === new Date().toDateString()
  return isToday
    ? date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
    : date.toLocaleDateString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' })
}

function mapResponse(data: GlmQuotaResponse): ProviderRateLimits {
  const limits = Array.isArray(data?.data?.limits) ? (data.data.limits as GlmQuotaLimit[]) : []
  let session: RateLimitWindow | null = null
  let weekly: RateLimitWindow | null = null

  for (const limit of limits) {
    if (typeof limit !== 'object' || limit === null || !isQuotaLimitType(limit)) {
      continue
    }
    if (limit.unit === UNIT_FIVE_HOUR) {
      session = toRateLimitWindow(limit, SESSION_WINDOW_MINUTES)
    } else if (limit.unit === UNIT_WEEKLY) {
      weekly = toRateLimitWindow(limit, WEEKLY_WINDOW_MINUTES)
    }
  }

  const planLevel =
    typeof data.data?.level === 'string' && data.data.level.length > 0 ? data.data.level : null

  return {
    provider: 'glm',
    session,
    weekly,
    ...(planLevel ? { planType: planLevel } : {}),
    updatedAt: Date.now(),
    error: session || weekly ? null : 'GLM usage response did not include quota windows',
    status: session || weekly ? 'ok' : 'error'
  }
}

function errorResult(status: ProviderRateLimits['status'], error: string): ProviderRateLimits {
  return {
    provider: 'glm',
    session: null,
    weekly: null,
    updatedAt: Date.now(),
    error,
    status
  }
}

export async function fetchGlmRateLimits(config: {
  platform: 'zai' | 'zhipu'
  apiKey: string
  signal?: AbortSignal
}): Promise<ProviderRateLimits> {
  if (!config.apiKey) {
    return errorResult('unavailable', 'No GLM API key configured')
  }

  const base = config.platform === 'zhipu' ? ZHIPU_BASE : ZAI_BASE
  const url = `${base}/api/monitor/usage/quota/limit`
  const requestSignal = config.signal
    ? AbortSignal.any([config.signal, AbortSignal.timeout(API_TIMEOUT_MS)])
    : AbortSignal.timeout(API_TIMEOUT_MS)

  try {
    const res = await net.fetch(url, {
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
        Accept: 'application/json'
      },
      signal: requestSignal
    })
    if (res.status === 401 || res.status === 403) {
      return errorResult('error', `GLM usage request unauthorized (HTTP ${res.status})`)
    }
    if (!res.ok) {
      return errorResult('error', `GLM usage request failed (HTTP ${res.status})`)
    }
    const data: unknown = await res.json()
    const payload: GlmQuotaResponse =
      typeof data === 'object' && data !== null ? (data as GlmQuotaResponse) : {}
    // Why: both platforms answer a bad key with HTTP 200 and a business-layer
    // {code: 401, success: false} body — without this check the missing
    // `data.limits` array degrades into a misleading "no quota windows" error.
    if (payload.success === false) {
      const code = typeof payload.code === 'number' ? payload.code : Number(payload.code)
      if (code === 401 || code === 403) {
        return errorResult(
          'error',
          'GLM API key was rejected — replace the key in Settings.'
        )
      }
      const msg = typeof payload.msg === 'string' ? payload.msg : 'GLM usage request failed'
      return errorResult('error', msg)
    }
    return mapResponse(payload)
  } catch (err) {
    return errorResult('error', err instanceof Error ? err.message : 'GLM usage request failed')
  }
}

// Why: one fetcher call per account keeps each request a plain single-key GET;
// the multi-account shape only exists at the service seam so the status bar can
// show a row per key while the inline segment shows the tightest window.
export async function fetchAllGlmAccountUsage(
  accounts: GlmCodingPlanAccount[],
  signal?: AbortSignal
): Promise<GlmAccountsUsage> {
  const usable = accounts.filter((account) => account.apiKey.length > 0)
  const rows: GlmAccountUsage[] = await Promise.all(
    usable.map(async (account) => ({
      id: account.id,
      label: account.label,
      limits: await fetchGlmRateLimits({
        platform: account.platform,
        apiKey: account.apiKey,
        signal
      })
    }))
  )
  return { accounts: rows, rollup: rollupGlmAccountUsage(rows) }
}

function rollupGlmAccountUsage(rows: GlmAccountUsage[]): ProviderRateLimits | null {
  const withData = rows.filter((row) => row.limits.session || row.limits.weekly)
  if (withData.length === 0) {
    // Why: keep a configured-but-failing rollup visible so the inline segment
    // surfaces the first account's error instead of hiding the provider.
    const failing = rows.find((row) => row.limits.status === 'error')
    return failing ? failing.limits : null
  }
  // Why: the inline segment is a danger signal — take the most consumed window
  // across accounts, not an average that would mask a nearly-exhausted key.
  const tightest = (
    pick: (row: GlmAccountUsage) => RateLimitWindow | null
  ): RateLimitWindow | null =>
    withData
      .map(pick)
      .filter((window): window is RateLimitWindow => window !== null)
      .sort((a, b) => b.usedPercent - a.usedPercent)[0] ?? null
  const session = tightest((row) => row.limits.session)
  const weekly = tightest((row) => row.limits.weekly)
  const planType = withData.map((row) => row.limits.planType).find((level) => level != null) ?? null
  return {
    provider: 'glm',
    session,
    weekly,
    ...(planType !== null ? { planType } : {}),
    updatedAt: withData.reduce((max, row) => Math.max(max, row.limits.updatedAt), 0),
    error: null,
    status: 'ok'
  }
}
