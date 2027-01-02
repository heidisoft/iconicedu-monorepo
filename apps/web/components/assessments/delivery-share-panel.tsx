'use client';

import { useState } from 'react';
import { createSupabaseBrowserClient } from '@iconicedu/web/lib/supabase/client';
import { createAssessmentApiClient } from '@iconicedu/web/lib/assessments/api';
import { Button, Input } from '@iconicedu/ui-web';
import { AdminEditorCard } from '@iconicedu/web/components/admin/admin-editor-tabs';
import { Copy, Check, Link2, RefreshCw } from 'lucide-react';

interface Props {
  deliveryId: string;
  accessToken?: string | null;
  publicUrl?: string | null;
  orgId: string;
}

export function DeliverySharePanel({
  deliveryId,
  accessToken: _initialToken,
  publicUrl: initialUrl,
  orgId,
}: Props) {
  const [publicUrl, setPublicUrl] = useState(initialUrl);
  const [generating, setGenerating] = useState(false);
  const [copied, setCopied] = useState(false);

  async function handleGenerate() {
    setGenerating(true);
    try {
      const api = createAssessmentApiClient(createSupabaseBrowserClient());
      const result = await api.generateToken(deliveryId, orgId);
      setPublicUrl(result.publicUrl);
    } finally {
      setGenerating(false);
    }
  }

  async function handleCopy() {
    if (!publicUrl) return;
    await navigator.clipboard.writeText(publicUrl);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  return (
    <AdminEditorCard
      title={
        <span className="flex items-center gap-2">
          <Link2 className="size-4 text-muted-foreground" aria-hidden />
          Public link
        </span>
      }
      description="Share this URL with anyone — no account required."
    >
      {publicUrl ? (
        <div className="flex gap-2">
          <Input
            value={publicUrl}
            readOnly
            className="flex-1 text-sm font-mono bg-muted/50 text-muted-foreground"
          />
          <Button variant="outline" size="sm" onClick={handleCopy} className="shrink-0">
            {copied ? (
              <>
                <Check className="mr-1.5 h-3.5 w-3.5 text-success" /> Copied
              </>
            ) : (
              <>
                <Copy className="mr-1.5 h-3.5 w-3.5" /> Copy
              </>
            )}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={handleGenerate}
            disabled={generating}
            title="Regenerate link (invalidates the old one)"
            className="shrink-0 text-muted-foreground"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${generating ? 'animate-spin' : ''}`} />
          </Button>
        </div>
      ) : (
        <div className="flex items-center justify-between gap-4">
          <p className="text-sm text-muted-foreground">
            No link generated yet. Generate one to allow anonymous access.
          </p>
          <Button
            size="sm"
            onClick={handleGenerate}
            disabled={generating}
            className="shrink-0"
          >
            {generating ? (
              <>
                <RefreshCw className="mr-1.5 h-3.5 w-3.5 animate-spin" /> Generating…
              </>
            ) : (
              'Generate link'
            )}
          </Button>
        </div>
      )}
    </AdminEditorCard>
  );
}
