'use client';

import * as React from 'react';
import {
  MESSAGE_REPORT_NOTE_MAX_LENGTH,
  MESSAGE_REPORT_REASONS,
  MESSAGE_REPORT_REASON_DETAILS,
  type MessageReportReason,
  type MessageVM,
} from '@iconicedu/shared-types';
import { Loader2 } from 'lucide-react';

import { Button } from '@iconicedu/ui-web/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@iconicedu/ui-web/ui/dialog';
import { Label } from '@iconicedu/ui-web/ui/label';
import { RadioGroup, RadioGroupItem } from '@iconicedu/ui-web/ui/radio-group';
import { Textarea } from '@iconicedu/ui-web/ui/textarea';

/** Sends the report; `error` says in plain words why it wasn't accepted. */
export type ReportMessageHandler = (input: {
  orgId: string;
  messageId: string;
  reason: MessageReportReason;
  note: string;
}) => Promise<{ error: string | null }>;

const MessageReportContext = React.createContext<((message: MessageVM) => void) | null>(
  null,
);

/** Opens the report dialog for a message; null where reporting isn't available. */
export function useReportMessage() {
  return React.useContext(MessageReportContext);
}

/** Asks what is wrong with a message and sends it to the people who handle reports. */
export function MessageReportDialog({
  orgId,
  messageId,
  reportMessage,
  onClose,
  title = 'Report message',
  sentTitle = 'Thank you for telling us',
}: {
  orgId: string;
  messageId: string;
  reportMessage: ReportMessageHandler;
  onClose: () => void;
  title?: string;
  sentTitle?: string;
}) {
  const [reason, setReason] = React.useState<MessageReportReason | null>(null);
  const [note, setNote] = React.useState('');
  const [state, setState] = React.useState<'choosing' | 'sending' | 'sent'>('choosing');
  const [error, setError] = React.useState<string | null>(null);

  const send = async () => {
    if (!reason) return;
    setState('sending');
    setError(null);
    const result = await reportMessage({
      orgId,
      messageId,
      reason,
      note: note.trim(),
    }).catch(() => ({ error: 'The report could not be sent. Try again.' }));
    setError(result.error);
    setState(result.error ? 'choosing' : 'sent');
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-md">
        {state === 'sent' ? (
          <>
            <DialogHeader>
              <DialogTitle>{sentTitle}</DialogTitle>
              <DialogDescription>
                {reason === 'child_safety'
                  ? 'The people responsible for safety at the academy have been told. If a child is in danger right now, call your local emergency number.'
                  : 'Someone at the academy will look at it. The person who wrote it isn’t told who reported it.'}
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button type="button" onClick={onClose}>
                Done
              </Button>
            </DialogFooter>
          </>
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>{title}</DialogTitle>
              <DialogDescription>
                The academy gets a copy of this message and a few around it. The person
                who wrote it isn’t told who reported it.
              </DialogDescription>
            </DialogHeader>
            <RadioGroup
              aria-label="What is wrong with it?"
              value={reason ?? ''}
              onValueChange={(value) => setReason(value as MessageReportReason)}
            >
              {MESSAGE_REPORT_REASONS.map((key) => (
                <Label
                  key={key}
                  htmlFor={`report-${key}`}
                  className="flex cursor-pointer items-start gap-3"
                >
                  <RadioGroupItem id={`report-${key}`} value={key} className="mt-0.5" />
                  <span className="flex flex-col gap-0.5">
                    <span className="font-medium">
                      {MESSAGE_REPORT_REASON_DETAILS[key].label}
                    </span>
                    <span className="text-xs font-normal text-muted-foreground">
                      {MESSAGE_REPORT_REASON_DETAILS[key].description}
                    </span>
                  </span>
                </Label>
              ))}
            </RadioGroup>
            <div className="flex flex-col gap-2">
              <Label htmlFor="report-note">Anything we should know? (optional)</Label>
              <Textarea
                id="report-note"
                value={note}
                maxLength={MESSAGE_REPORT_NOTE_MAX_LENGTH}
                onChange={(event) => setNote(event.target.value)}
              />
            </div>
            {error ? (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            ) : null}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={onClose}>
                Cancel
              </Button>
              <Button
                type="button"
                disabled={!reason || state === 'sending'}
                onClick={() => void send()}
              >
                {state === 'sending' ? (
                  <Loader2 className="mr-2 size-4 animate-spin" />
                ) : null}
                Send report
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** Lets every message menu inside it report a message (ADR-028 §10). */
export function MessageReportProvider({
  reportMessage,
  children,
}: {
  /** Leave out where reporting is off; the menus then don't offer it. */
  reportMessage?: ReportMessageHandler;
  children: React.ReactNode;
}) {
  const [message, setMessage] = React.useState<MessageVM | null>(null);
  return (
    <MessageReportContext.Provider value={reportMessage ? setMessage : null}>
      {children}
      {message && reportMessage ? (
        <MessageReportDialog
          key={message.ids.id}
          orgId={message.ids.orgId}
          messageId={message.ids.id}
          reportMessage={reportMessage}
          onClose={() => setMessage(null)}
        />
      ) : null}
    </MessageReportContext.Provider>
  );
}
