import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { requireOrgPermission } from '@iconicedu/api/lib/auth/org-access';
import { createSupabaseServiceClient } from '@iconicedu/api/lib/supabase/service';
import { parseOrgProfileInput } from './org-profile.dto';
import { OrgProfileService } from './org-profile.service';

jest.mock('@iconicedu/api/lib/supabase/service', () => ({
  createSupabaseServiceClient: jest.fn(),
}));
jest.mock('@iconicedu/api/lib/auth/org-access', () => ({
  requireOrgPermission: jest.fn(),
}));

const ORG = '11111111-1111-4111-8111-111111111111';
const ROW = {
  id: ORG,
  name: 'Iconic Academy',
  slug: 'i',
  contact_email: 'hello@example.test',
  contact_phone: null,
  website_url: null,
  address: null,
  timezone: 'Australia/Sydney',
};

function client(result: { data: unknown; error: unknown }) {
  const chain = {
    from: jest.fn(() => chain),
    select: jest.fn(() => chain),
    update: jest.fn(() => chain),
    eq: jest.fn(() => chain),
    is: jest.fn(() => chain),
    maybeSingle: jest.fn(async () => result),
  };
  jest.mocked(createSupabaseServiceClient).mockReturnValue(chain as never);
  return chain;
}

describe('parseOrgProfileInput', () => {
  it('trims, nulls empty fields and adds https to a bare website', () => {
    expect(
      parseOrgProfileInput({
        name: '  Iconic Academy ',
        contactEmail: '',
        contactPhone: ' +61 2 5550 0000 ',
        websiteUrl: 'example.test',
        address: '   ',
        timezone: 'Australia/Sydney',
      }),
    ).toEqual({
      name: 'Iconic Academy',
      contactEmail: null,
      contactPhone: '+61 2 5550 0000',
      websiteUrl: 'https://example.test',
      address: null,
      timezone: 'Australia/Sydney',
    });
  });

  it.each([
    [{ name: '' }, 'Name is required'],
    [{ name: 'A', contactEmail: 'nope' }, 'Enter a valid contact email'],
    [{ name: 'A', timezone: 'Mars/Base' }, 'Choose a timezone from the list'],
  ])('refuses %j', (body, message) => {
    expect(() => parseOrgProfileInput(body)).toThrow(new BadRequestException(message));
  });
});

describe('OrgProfileService', () => {
  beforeEach(() => jest.mocked(requireOrgPermission).mockResolvedValue({} as never));

  it('loads the details for settings managers', async () => {
    client({ data: ROW, error: null });
    await expect(new OrgProfileService().get('auth-1', ORG)).resolves.toMatchObject({
      name: 'Iconic Academy',
      contactEmail: 'hello@example.test',
      timezone: 'Australia/Sydney',
    });
    expect(requireOrgPermission).toHaveBeenCalledWith('auth-1', ORG, 'settings.general');
  });

  it('saves every field and records who changed it', async () => {
    const chain = client({ data: { ...ROW, name: 'New name' }, error: null });
    const saved = await new OrgProfileService().update('auth-1', ORG, {
      name: 'New name',
      contactEmail: null,
      contactPhone: null,
      websiteUrl: null,
      address: null,
      timezone: null,
    });
    expect(saved.name).toBe('New name');
    expect(chain.update).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'New name',
        contact_email: null,
        updated_by: 'auth-1',
      }),
    );
    expect(chain.eq).toHaveBeenCalledWith('id', ORG);
  });

  it('refuses people without the settings permission before touching the row', async () => {
    jest
      .mocked(requireOrgPermission)
      .mockRejectedValue(
        new ForbiddenException('Organization settings permission required'),
      );
    const chain = client({ data: ROW, error: null });
    await expect(new OrgProfileService().get('auth-2', ORG)).rejects.toThrow(
      ForbiddenException,
    );
    expect(chain.from).not.toHaveBeenCalled();
  });
});
