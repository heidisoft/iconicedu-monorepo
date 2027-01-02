'use client';

import * as React from 'react';
import type { AiProviderId, OrgAiSettingsVM } from '@iconicedu/shared-types';
import {
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Switch,
  toast,
} from '@iconicedu/ui-web';
import {
  AdminField,
  AdminFormActions,
  AdminSubmitButton,
  AdminSwitchField,
} from '@iconicedu/web/components/admin/admin-form';
import {
  ADMIN_EDITOR_FIELD_GRID,
  AdminEditorCard,
  AdminEditorPanel,
} from '@iconicedu/web/components/admin/admin-editor-tabs';
import { AdminFieldsCardSkeleton } from '@iconicedu/web/components/admin/admin-skeletons';
import { createApiClient } from '@iconicedu/web/lib/api/http-client';
import { createSupabaseBrowserClient } from '@iconicedu/web/lib/supabase/client';

type AiSettingsSectionProps = {
  orgId: string;
};

const PROVIDER_LABELS: Record<AiProviderId, string> = {
  anthropic: 'Anthropic (Claude)',
  openai: 'OpenAI',
};

const PROVIDER_MODEL_PLACEHOLDERS: Record<AiProviderId, string> = {
  anthropic: 'claude-haiku-4-5-20251001',
  openai: 'gpt-4o-mini',
};

export function AiSettingsSection({ orgId }: AiSettingsSectionProps) {
  const supabase = React.useMemo(() => createSupabaseBrowserClient(), []);
  const [settings, setSettings] = React.useState<OrgAiSettingsVM | null>(null);
  const [isLoading, setIsLoading] = React.useState(true);
  const [isSaving, setIsSaving] = React.useState(false);

  const [provider, setProvider] = React.useState<AiProviderId>('anthropic');
  const [model, setModel] = React.useState('');
  const [apiKey, setApiKey] = React.useState('');
  const [messagingFeaturesEnabled, setMessagingFeaturesEnabled] = React.useState(false);

  const loadSettings = React.useCallback(async () => {
    setIsLoading(true);
    try {
      const api = createApiClient(supabase);
      const data = await api.get<OrgAiSettingsVM>('/org-ai-settings', { orgId });
      setSettings(data);
      setProvider(data.provider);
      setModel(data.model ?? '');
      setMessagingFeaturesEnabled(data.messagingFeaturesEnabled);
      setApiKey('');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to load AI settings.');
    } finally {
      setIsLoading(false);
    }
  }, [orgId, supabase]);

  React.useEffect(() => {
    void loadSettings();
  }, [loadSettings]);

  // A key saved for one provider isn't valid for another, so switching
  // providers always requires a fresh key — mirrors the check apps/api
  // enforces on save.
  const providerChanged = Boolean(settings) && provider !== settings?.provider;
  const willHaveApiKey =
    Boolean(apiKey.trim()) || (Boolean(settings?.hasApiKey) && !providerChanged);

  const handleSave = React.useCallback(async () => {
    setIsSaving(true);
    try {
      const api = createApiClient(supabase);
      await api.put<OrgAiSettingsVM>('/org-ai-settings', {
        orgId,
        provider,
        model: model.trim() || null,
        apiKey: apiKey.trim() || undefined,
        messagingFeaturesEnabled,
      });
      toast.success('AI settings saved');
      await loadSettings();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to save AI settings.');
    } finally {
      setIsSaving(false);
    }
  }, [apiKey, loadSettings, messagingFeaturesEnabled, model, orgId, provider, supabase]);

  if (isLoading) {
    return (
      <div role="status" aria-busy="true">
        <span className="sr-only">Loading AI settings…</span>
        <AdminFieldsCardSkeleton fields={4} />
      </div>
    );
  }

  return (
    <AdminEditorPanel
      title="AI-assisted messaging"
      description="Bring your own provider key to power draft refinement and suggested replies. Each organization is billed on its own key; nothing is shared across organizations."
    >
      <form
        className="flex flex-col gap-4"
        aria-label="AI settings"
        onSubmit={(event) => {
          event.preventDefault();
          void handleSave();
        }}
      >
        <AdminEditorCard title="Features">
          <AdminSwitchField
            id="ai-messaging-enabled"
            label="Enable AI message features"
            description="Turns on draft refinement and suggested replies for eligible profiles in this organization. Requires an API key below."
          >
            <Switch
              id="ai-messaging-enabled"
              checked={messagingFeaturesEnabled}
              disabled={isSaving || !willHaveApiKey}
              onCheckedChange={setMessagingFeaturesEnabled}
            />
          </AdminSwitchField>
        </AdminEditorCard>

        <AdminEditorCard
          title="Provider"
          description="Which AI provider and model to use, and the key to call it with."
          bodyClassName={ADMIN_EDITOR_FIELD_GRID}
        >
          <AdminField id="ai-provider" label="Provider">
            <Select
              value={provider}
              onValueChange={(value) => setProvider(value as AiProviderId)}
              disabled={isSaving}
            >
              <SelectTrigger id="ai-provider" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {(Object.keys(PROVIDER_LABELS) as AiProviderId[]).map((id) => (
                  <SelectItem key={id} value={id}>
                    {PROVIDER_LABELS[id]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </AdminField>

          <AdminField id="ai-model" label="Model">
            <Input
              id="ai-model"
              value={model}
              onChange={(event) => setModel(event.target.value)}
              placeholder={PROVIDER_MODEL_PLACEHOLDERS[provider]}
              disabled={isSaving}
            />
          </AdminField>

          <AdminField
            id="ai-api-key"
            label="API key"
            className="sm:col-span-2"
            description={
              <>
                {providerChanged
                  ? 'Switching providers — enter a new API key for the selected provider.'
                  : settings?.hasApiKey
                    ? 'Leave blank to keep the currently saved key, or paste a new one to rotate it.'
                    : 'This key is encrypted before it is stored and is never shown again.'}
              </>
            }
          >
            <Input
              id="ai-api-key"
              type="password"
              autoComplete="off"
              value={apiKey}
              onChange={(event) => setApiKey(event.target.value)}
              placeholder={
                settings?.hasApiKey && !providerChanged
                  ? `Saved key ending in •••• ${settings.apiKeyLastFour}`
                  : 'Paste the provider API key'
              }
              disabled={isSaving}
            />
          </AdminField>
        </AdminEditorCard>

        <AdminFormActions>
          <AdminSubmitButton pending={isSaving}>Save AI settings</AdminSubmitButton>
        </AdminFormActions>
      </form>
    </AdminEditorPanel>
  );
}
