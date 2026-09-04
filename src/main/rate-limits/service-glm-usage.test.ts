import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ProviderRateLimits } from '../../shared/rate-limit-types'
import type { GlmCodingPlanAccount } from '../../shared/global-settings-types'
import { RateLimitService } from './service'
import { fetchClaudeRateLimits } from './claude-fetcher'
import { fetchCodexRateLimits } from './codex-fetcher'
import { fetchAllGlmAccountUsage } from './glm-fetcher'
import {
  deferred,
  flushMicrotasks,
  okProvider,
  resetRateLimitProviderMocks
} from './rate-limit-service-test-harness'

vi.mock('./claude-fetcher', () => ({
  fetchClaudeRateLimits: vi.fn(),
  fetchManagedAccountUsage: vi.fn()
}))

vi.mock('./codex-fetcher', () => ({
  consumeCodexRateLimitResetCredit: vi.fn(),
  fetchCodexRateLimits: vi.fn()
}))

vi.mock('./gemini-usage-fetcher', () => ({
  fetchGeminiRateLimits: vi.fn()
}))

vi.mock('./kimi-fetcher', () => ({
  fetchKimiRateLimits: vi.fn()
}))

vi.mock('./opencode-go-usage-fetcher', () => ({
  fetchOpenCodeGoRateLimits: vi.fn()
}))

vi.mock('./minimax-fetcher', () => ({
  fetchMiniMaxRateLimits: vi.fn()
}))

vi.mock('./glm-fetcher', () => ({
  fetchGlmRateLimits: vi.fn(),
  fetchAllGlmAccountUsage: vi.fn()
}))

vi.mock('./grok-fetcher', () => ({
  fetchGrokRateLimits: vi.fn()
}))

vi.mock('./grok-auth', () => ({
  readGrokAuthSession: vi.fn(() => ({ status: 'missing' }))
}))

vi.mock('../minimax/minimax-cookie-store', () => ({
  hasMiniMaxSessionCookie: vi.fn(() => false)
}))

const account = (id: string, apiKey: string, label = id): GlmCodingPlanAccount => ({
  id,
  label,
  platform: 'zai',
  apiKey
})

const accountsUsage = (
  rows: { id: string; label: string; limits: ProviderRateLimits }[],
  rollup: ProviderRateLimits | null
) => ({ accounts: rows, rollup })

describe('RateLimitService GLM usage', () => {
  beforeEach(() => {
    resetRateLimitProviderMocks()
    vi.mocked(fetchClaudeRateLimits).mockResolvedValue(okProvider('claude', 7))
    vi.mocked(fetchCodexRateLimits).mockResolvedValue(okProvider('codex', 20))
  })

  it('fetches every configured GLM account alongside other providers', async () => {
    const service = new RateLimitService()
    service.setGlmConfigResolver(() => [account('a1', 'tok-abc', 'Work'), account('a2', 'tok-def', 'Personal')])
    vi.mocked(fetchAllGlmAccountUsage).mockResolvedValueOnce(
      accountsUsage(
        [
          { id: 'a1', label: 'Work', limits: okProvider('glm', 33) },
          { id: 'a2', label: 'Personal', limits: okProvider('glm', 80) }
        ],
        okProvider('glm', 80)
      )
    )

    await service.refresh()

    expect(fetchAllGlmAccountUsage).toHaveBeenCalledWith(
      [account('a1', 'tok-abc', 'Work'), account('a2', 'tok-def', 'Personal')],
      expect.any(AbortSignal)
    )
    const state = service.getState()
    expect(state.glm?.status).toBe('ok')
    expect(state.glm?.session?.usedPercent).toBe(80)
    expect(state.glmAccounts.map((row) => row.id)).toEqual(['a1', 'a2'])
    expect(state.glmAccounts[1]?.limits.session?.usedPercent).toBe(80)
  })

  it('reports unavailable without fetching when no account is configured', async () => {
    const service = new RateLimitService()
    service.setGlmConfigResolver(() => [])

    await service.refresh()

    expect(fetchAllGlmAccountUsage).not.toHaveBeenCalled()
    const state = service.getState()
    expect(state.glm?.status).toBe('unavailable')
    expect(state.glmAccounts).toEqual([])
  })

  it('isolates GLM failures from other providers', async () => {
    const service = new RateLimitService()
    service.setGlmConfigResolver(() => [account('a1', 'tok-abc')])
    vi.mocked(fetchAllGlmAccountUsage).mockRejectedValueOnce(new Error('glm down'))

    await service.refresh()

    const state = service.getState()
    expect(state.glm?.status).toBe('error')
    expect(state.glm?.error).toBe('glm down')
    expect(state.claude?.status).toBe('ok')
  })

  it('discards the previous GLM snapshot when its config hash changes', async () => {
    const service = new RateLimitService()
    let apiKey = 'tok-one'
    service.setGlmConfigResolver(() => [account('a1', apiKey)])
    vi.mocked(fetchAllGlmAccountUsage)
      .mockResolvedValueOnce(accountsUsage([{ id: 'a1', label: 'a1', limits: okProvider('glm', 40) }], okProvider('glm', 40)))
      .mockResolvedValueOnce(accountsUsage([{ id: 'a1', label: 'a1', limits: okProvider('glm', 10) }], okProvider('glm', 10)))

    await service.refresh()
    expect(service.getState().glm?.session?.usedPercent).toBe(40)

    apiKey = 'tok-two'
    await service.refresh()

    expect(fetchAllGlmAccountUsage).toHaveBeenCalledTimes(2)
    expect(service.getState().glm?.session?.usedPercent).toBe(10)
  })

  it('does not apply an in-flight GLM result fetched with a superseded config', async () => {
    const service = new RateLimitService()
    let apiKey = 'tok-one'
    service.setGlmConfigResolver(() => [account('a1', apiKey)])
    const firstCycle = deferred<{ accounts: { id: string; label: string; limits: ProviderRateLimits }[]; rollup: ProviderRateLimits | null }>()
    vi.mocked(fetchAllGlmAccountUsage).mockImplementationOnce(() => firstCycle.promise)

    const first = service.refresh()
    await flushMicrotasks()

    // Edit settings while the fetch is in flight; no second refresh yet.
    apiKey = 'tok-two'

    firstCycle.resolve(accountsUsage([{ id: 'a1', label: 'a1', limits: okProvider('glm', 50) }], okProvider('glm', 50)))
    await first

    expect(service.getState().glm?.session?.usedPercent).not.toBe(50)

    vi.mocked(fetchAllGlmAccountUsage).mockResolvedValueOnce(
      accountsUsage([{ id: 'a1', label: 'a1', limits: okProvider('glm', 10) }], okProvider('glm', 10))
    )
    await service.refresh()

    expect(service.getState().glm?.session?.usedPercent).toBe(10)
  })
})
