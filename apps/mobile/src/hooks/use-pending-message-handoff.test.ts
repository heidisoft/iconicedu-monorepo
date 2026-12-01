import { act, renderHook } from '@testing-library/react-native';
import { useState } from 'react';
import type { MessageVM } from '@iconicedu/shared-types';
import type { PendingUpload } from '@/components/messages/pending-message-row';
import { usePendingMessageHandoff } from './use-pending-message-handoff';

const pending = (id: string): PendingUpload => ({
  id,
  type: 'text',
  attachments: [],
  senderName: 'Me',
  createdAt: '2026-01-01T00:00:00Z',
  caption: 'hi',
  clientMessageId: id,
});
const message = (id: string) => ({ ids: { id, orgId: 'org-1' } }) as unknown as MessageVM;

function setup(initialMessages: MessageVM[]) {
  return renderHook(
    ({ messages }: { messages: MessageVM[] }) => {
      const [uploads, setUploads] = useState([pending('c1'), pending('c2')]);
      const visible = usePendingMessageHandoff(messages, uploads, setUploads);
      return { visible, uploads };
    },
    { initialProps: { messages: initialMessages } },
  );
}

describe('usePendingMessageHandoff', () => {
  it('keeps rows until the confirmed message is in the list', () => {
    const { result } = setup([message('m0')]);
    expect(result.current.visible.map((p) => p.id)).toEqual(['c1', 'c2']);
  });

  it('hides a row in the same render its message arrives, then prunes it', () => {
    const { result, rerender } = setup([message('m0')]);
    act(() => rerender({ messages: [message('m0'), message('c1')] }));
    expect(result.current.visible.map((p) => p.id)).toEqual(['c2']);
    expect(result.current.uploads.map((p) => p.id)).toEqual(['c2']);
  });
});
