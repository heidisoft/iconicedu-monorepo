import { Button } from '@iconicedu/ui-web/ui/button';

export function ProfileFormActions({
  onCancel,
  onSave,
  saving = false,
  saveDisabled = false,
  saveLabel = 'Save changes',
}: {
  onCancel?: () => void;
  onSave?: () => void | Promise<void>;
  saving?: boolean;
  saveDisabled?: boolean;
  saveLabel?: string;
}) {
  return (
    <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border/60 pt-4">
      {onCancel && (
        <Button type="button" variant="ghost" disabled={saving} onClick={onCancel}>
          Cancel
        </Button>
      )}
      {onSave && (
        <Button type="button" onClick={onSave} disabled={saving || saveDisabled}>
          {saving ? 'Saving…' : saveLabel}
        </Button>
      )}
    </div>
  );
}
