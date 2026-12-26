'use client';

import * as React from 'react';
import { Copy, UserPlus } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { toast } from '@iconicedu/ui-web';

import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@iconicedu/ui-web';

import {
  AdminField,
  AdminFieldGroup,
  AdminFormStatus,
  AdminSubmitButton,
} from '@iconicedu/web/components/admin/admin-form';
import type { AdminInviteInput, AdminInviteResultVM } from '@iconicedu/shared-types';
import { createApiClient } from '@iconicedu/web/lib/api/http-client';
import { createSupabaseBrowserClient } from '@iconicedu/web/lib/supabase/client';

export function InviteUserDialog({
  orgId,
  className,
}: {
  orgId: string;
  className?: string;
}) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = React.useState(false);
  const [profileKind, setProfileKind] = React.useState<'guardian' | 'educator' | 'staff'>(
    'guardian',
  );
  const [generatedInviteUrl, setGeneratedInviteUrl] = React.useState<string | null>(null);
  const formRef = React.useRef<HTMLFormElement | null>(null);

  const handleOpenChange = (next: boolean) => {
    setOpen(next);
    if (!next) {
      setErrorMessage(null);
      formRef.current?.reset();
      setGeneratedInviteUrl(null);
    }
  };

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setIsSubmitting(true);
    setErrorMessage(null);

    const formData = new FormData(event.currentTarget);
    try {
      const result = await createApiClient(
        createSupabaseBrowserClient(),
      ).post<AdminInviteResultVM>(`/admin/users/${orgId}/invites`, {
        email: String(formData.get('email') ?? ''),
        profileKind: String(
          formData.get('profileKind') ?? profileKind,
        ) as AdminInviteInput['profileKind'],
        mode: 'invite',
        linkType: 'invite',
        redirectBaseUrl: window.location.origin,
      } satisfies AdminInviteInput);
      const inviteLink = result.actionLink ?? result.inviteUrl;
      if (inviteLink) {
        setGeneratedInviteUrl(inviteLink);
      }
      if (result.alreadyRegistered) {
        toast.success(
          'User set up — already has an account, so no invite email was sent. Share the login link below.',
        );
      } else {
        toast.success('Invite email sent');
      }
      router.refresh();
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : 'Unable to send invite at this time.',
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleCopyInviteUrl = async () => {
    if (!generatedInviteUrl) {
      return;
    }

    if (!navigator?.clipboard?.writeText) {
      toast.error('Clipboard not available');
      return;
    }

    try {
      await navigator.clipboard.writeText(generatedInviteUrl);
      toast.success('Invite link copied');
    } catch {
      toast.error('Unable to copy invite link');
    }
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogTrigger asChild>
        <Button size="sm" className={className} type="button">
          <UserPlus className="mr-1.5 h-3.5 w-3.5" />
          Invite Users
        </Button>
      </DialogTrigger>
      <DialogContent className="space-y-4 sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Invite guardians, educators, or staff</DialogTitle>
          <DialogDescription>
            Send a Supabase invite email or copy the invite URL to share it manually.
          </DialogDescription>
        </DialogHeader>
        <form ref={formRef} onSubmit={handleSubmit} className="space-y-4">
          <AdminFieldGroup>
            <AdminField id="invite-email" label="Email address" required>
              <Input
                id="invite-email"
                name="email"
                type="email"
                required
                disabled={isSubmitting}
                placeholder="user@example.com"
              />
            </AdminField>
            <AdminField id="invite-kind" label="Type" required>
              <Select
                name="profileKind"
                value={profileKind}
                onValueChange={(value) =>
                  setProfileKind(value as 'guardian' | 'educator' | 'staff')
                }
                disabled={isSubmitting}
              >
                <SelectTrigger id="invite-kind" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {(['guardian', 'educator', 'staff'] as const).map((kind) => (
                    <SelectItem key={kind} value={kind}>
                      <span className="capitalize">{kind}</span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </AdminField>
          </AdminFieldGroup>
          <AdminFormStatus error={errorMessage} />
          {generatedInviteUrl && (
            <div className="rounded-lg border border-border bg-muted px-3 py-2 text-sm">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs text-muted-foreground wrap-break-word">
                  {generatedInviteUrl}
                </span>
                <Button
                  variant="ghost"
                  size="sm"
                  className="px-2"
                  onClick={handleCopyInviteUrl}
                  disabled={isSubmitting}
                  type="button"
                >
                  <Copy className="size-4" />
                  <span className="sr-only">Copy invite link</span>
                </Button>
              </div>
            </div>
          )}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => handleOpenChange(false)}
            >
              {generatedInviteUrl ? 'Done' : 'Cancel'}
            </Button>
            <AdminSubmitButton pending={isSubmitting} pendingLabel="Sending…">
              Send invite email
            </AdminSubmitButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
