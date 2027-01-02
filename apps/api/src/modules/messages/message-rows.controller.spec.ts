import { BadRequestException } from '@nestjs/common';
import { MessagesController } from './messages.controller';

const ORG = '00000000-0000-4000-8000-000000000001';
const MESSAGE = '00000000-0000-4000-8000-000000000002';

function setup() {
  const list = jest.fn(async () => ({}));
  const threads = jest.fn(async () => ({}));
  const controller = new MessagesController({} as never, { list, threads } as never);
  const req = { headers: { authorization: 'Bearer token' } } as never;
  return { controller, list, threads, req };
}

describe('GET /messages/rows', () => {
  it('passes checked ids and the page through', async () => {
    const { controller, list, req } = setup();
    await controller.rows(
      req,
      ORG,
      undefined,
      '20',
      undefined,
      `${MESSAGE}`,
      undefined,
      undefined,
      undefined,
    );
    expect(list).toHaveBeenCalledWith(
      'token',
      expect.objectContaining({
        orgId: ORG,
        limit: 20,
        messageIds: [MESSAGE],
      }),
    );
  });

  it.each([
    [
      'a filter hidden in the parent message id',
      { parentMessageId: `${MESSAGE},id.neq.0` },
    ],
    ['an org id that is not one', { orgId: 'org' }],
    ['a message id that is not one', { messageIds: `${MESSAGE},nope` }],
    ['a page too large', { limit: '1000' }],
  ])('refuses %s before reading anything', async (_label, bad) => {
    const { controller, list, req } = setup();
    const input = {
      orgId: ORG,
      limit: undefined,
      messageIds: undefined,
      parentMessageId: undefined,
      ...bad,
    } as Record<string, string | undefined>;
    expect(() =>
      controller.rows(
        req,
        input.orgId,
        undefined,
        input.limit,
        undefined,
        input.messageIds,
        MESSAGE,
        input.parentMessageId,
        undefined,
      ),
    ).toThrow(BadRequestException);
    expect(list).not.toHaveBeenCalled();
  });
});

describe('GET /messages/thread-rows', () => {
  it('needs a channel or a thread', () => {
    const { controller, threads, req } = setup();
    expect(() => controller.threadRows(req, ORG, undefined, undefined)).toThrow(
      BadRequestException,
    );
    expect(threads).not.toHaveBeenCalled();
  });
});
