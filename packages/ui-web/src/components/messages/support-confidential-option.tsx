'use client';

import { Lock } from 'lucide-react';
import { SUPPORT_CATEGORY_DETAILS } from '@iconicedu/shared-types';
import { Checkbox } from '@iconicedu/ui-web/ui/checkbox';
import { Label } from '@iconicedu/ui-web/ui/label';

/** Above the composer in the support channel, for the people who ask there. */
export function SupportConfidentialOption({
  value,
  onChange,
}: {
  value: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <div className="flex flex-col gap-1 border-t border-border px-4 pt-2 text-xs">
      <div className="flex items-center gap-2">
        <Checkbox
          id="support-confidential"
          checked={value}
          aria-describedby="support-confidential-hint"
          onCheckedChange={(checked) => onChange(checked === true)}
        />
        <Label
          htmlFor="support-confidential"
          className="inline-flex items-center gap-1 text-xs font-normal"
        >
          <Lock className="size-3" aria-hidden /> Ask in confidence
        </Label>
      </div>
      <p id="support-confidential-hint" className="text-muted-foreground">
        {SUPPORT_CATEGORY_DETAILS.confidential.description}
      </p>
    </div>
  );
}
