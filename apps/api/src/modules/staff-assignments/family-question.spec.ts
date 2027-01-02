import { BadRequestException } from '@nestjs/common';
import { FAMILY_QUESTION_MAX_LENGTH } from '@iconicedu/shared-types';
import { parseFamilyQuestion } from './family-contacts.service';

const orgId = '00000000-0000-4000-8000-000000000001';

describe('parseFamilyQuestion', () => {
  it('trims the question and keeps a retry id', () => {
    expect(
      parseFamilyQuestion({
        orgId,
        content: '  Hello  ',
        clientMessageId: '00000000-0000-4000-8000-000000000002',
      }),
    ).toEqual({
      orgId,
      content: 'Hello',
      clientMessageId: '00000000-0000-4000-8000-000000000002',
    });
  });

  it('refuses an empty, overlong or malformed question', () => {
    for (const body of [
      { orgId, content: '   ' },
      { orgId, content: 42 },
      { orgId, content: 'x'.repeat(FAMILY_QUESTION_MAX_LENGTH + 1) },
      { orgId, content: 'Hi', clientMessageId: 'not-a-uuid' },
      { orgId: 'nope', content: 'Hi' },
      null,
    ])
      expect(() => parseFamilyQuestion(body)).toThrow(BadRequestException);
  });
});
