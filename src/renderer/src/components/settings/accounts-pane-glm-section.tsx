import { ExternalLink, Plus, RefreshCw, Trash2 } from 'lucide-react'
import { translate } from '@/i18n/i18n'
import type { GlmCodingPlanAccount } from '../../../../shared/global-settings-types'
import { useAppStore } from '../../store'
import { Badge } from '../ui/badge'
import { Button } from '../ui/button'
import { Input } from '../ui/input'
import { Label } from '../ui/label'
import { SettingsSegmentedControl } from './SettingsFormControls'
import { GlmIcon } from '../status-bar/icons'
import { SearchableSetting } from './SearchableSetting'

const GLM_ZHIPU_CONSOLE_URL = 'https://open.bigmodel.cn/usercenter/apikeys'

function accountUsageBadge(account: {
  label: string
  limits: { session: { usedPercent: number } | null; weekly: { usedPercent: number } | null }
}): string {
  const parts: string[] = []
  if (account.limits.session) {
    parts.push(`${Math.round(account.limits.session.usedPercent)}% (5h)`)
  }
  if (account.limits.weekly) {
    parts.push(`${Math.round(account.limits.weekly.usedPercent)}% (wk)`)
  }
  return parts.join(' · ')
}

export function GlmAccountsSection(): React.JSX.Element {
  const settings = useAppStore((s) => s.settings)
  const updateSettings = useAppStore((s) => s.updateSettings)
  const glmAccounts = useAppStore((s) => s.rateLimits.glmAccounts)
  const refreshRateLimits = useAppStore((s) => s.refreshRateLimits)

  const accounts = settings?.glmCodingPlanAccounts ?? []

  const writeAccounts = (next: GlmCodingPlanAccount[]): void => {
    updateSettings({ glmCodingPlanAccounts: next })
  }

  const patchAccount = (id: string, patch: Partial<GlmCodingPlanAccount>): void => {
    writeAccounts(accounts.map((account) => (account.id === id ? { ...account, ...patch } : account)))
  }

  const addAccount = (): void => {
    writeAccounts([
      ...accounts,
      { id: crypto.randomUUID(), label: '', platform: 'zai', apiKey: '' }
    ])
  }

  return (
    <section key="glm" id="accounts-glm" className="space-y-4 scroll-mt-6">
      <div className="flex items-start justify-between gap-3">
        <div className="space-y-1">
          <h3 className="flex items-center gap-2 text-sm font-semibold">
            <GlmIcon size={16} />
            {translate('auto.components.settings.AccountsPane.glmTitle', 'GLM Coding Plan')}
          </h3>
          <p className="text-xs text-muted-foreground">
            {translate(
              'auto.components.settings.AccountsPane.glmAccountsDesc',
              'Add one entry per GLM Coding Plan API key (Z.AI or Zhipu). Each key gets its own 5-hour and weekly usage row in the status bar.'
            )}
          </p>
        </div>
        <a
          href={GLM_ZHIPU_CONSOLE_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
        >
          {translate('auto.components.settings.AccountsPane.glmOpenConsole', 'Open console')}
          <ExternalLink className="size-3" />
        </a>
      </div>

      <SearchableSetting
        title={translate('auto.components.settings.AccountsPane.glmAccountsTitle', 'API keys')}
        description={translate(
          'auto.components.settings.AccountsPane.glmAccountsStoredLocally',
          'Stored locally and sent only to z.ai / open.bigmodel.cn for usage refreshes.'
        )}
        keywords={['glm', 'zai', 'zhipu', 'api key', 'quota', 'rate limit', 'status bar']}
        className="space-y-3"
      >
        {accounts.length === 0 ? (
          <p className="text-xs text-muted-foreground">
            {translate(
              'auto.components.settings.AccountsPane.glmNoAccounts',
              'No GLM account configured yet.'
            )}
          </p>
        ) : null}
        {accounts.map((account) => {
          const usage = glmAccounts.find((row) => row.id === account.id)
          const badge = usage ? accountUsageBadge(usage) : ''
          return (
            <div
              key={account.id}
              className="space-y-2 rounded-lg border border-border/60 bg-muted/20 p-3"
            >
              <div className="flex items-center gap-2">
                <Input
                  type="text"
                  value={account.label}
                  onChange={(e) => patchAccount(account.id, { label: e.target.value })}
                  placeholder={translate(
                    'auto.components.settings.AccountsPane.glmLabelPlaceholder',
                    'Account label (e.g. Work)'
                  )}
                  spellCheck={false}
                  className="h-7 flex-1 text-xs"
                />
                <Button
                  variant="ghost"
                  size="xs"
                  aria-label={translate(
                    'auto.components.settings.AccountsPane.glmRemoveAccount',
                    'Remove account'
                  )}
                  onClick={() => writeAccounts(accounts.filter((item) => item.id !== account.id))}
                  className="h-7 shrink-0 text-muted-foreground hover:text-foreground"
                >
                  <Trash2 className="size-3.5" />
                </Button>
              </div>
              <SettingsSegmentedControl<'zai' | 'zhipu'>
                value={account.platform}
                onChange={(platform) => patchAccount(account.id, { platform })}
                ariaLabel={translate(
                  'auto.components.settings.AccountsPane.glmPlatform',
                  'GLM platform'
                )}
                size="sm"
                options={[
                  { value: 'zai', label: 'Z.AI' },
                  { value: 'zhipu', label: 'Zhipu' }
                ]}
              />
              <div className="flex items-center gap-2">
                <Input
                  type="password"
                  placeholder={translate(
                    'auto.components.settings.AccountsPane.glmApiKeyPlaceholder',
                    'Paste your GLM API key'
                  )}
                  value={account.apiKey}
                  onChange={(e) => patchAccount(account.id, { apiKey: e.target.value })}
                  spellCheck={false}
                  className="h-7 flex-1 text-xs"
                />
                {badge ? (
                  <Badge variant="secondary" className="shrink-0 tabular-nums text-[10px]">
                    {badge}
                  </Badge>
                ) : null}
              </div>
            </div>
          )
        })}
        <div className="flex items-center gap-2">
          <Button variant="outline" size="xs" onClick={addAccount} className="h-7 gap-1 text-xs">
            <Plus className="size-3" />
            {translate('auto.components.settings.AccountsPane.glmAddAccount', 'Add account')}
          </Button>
          <Button
            variant="ghost"
            size="xs"
            onClick={() => void refreshRateLimits()}
            className="h-7 gap-1 text-xs text-muted-foreground hover:text-foreground"
          >
            <RefreshCw className="size-3" />
            {translate('auto.components.settings.AccountsPane.glmRefresh', 'Refresh usage')}
          </Button>
        </div>
        <Label className="sr-only">
          {translate('auto.components.settings.AccountsPane.glmAccountsTitle', 'API keys')}
        </Label>
      </SearchableSetting>
    </section>
  )
}
