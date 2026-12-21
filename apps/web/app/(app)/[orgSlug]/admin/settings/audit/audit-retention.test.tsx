import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { AuditRetention } from './audit-retention';

const { get, put } = vi.hoisted(() => ({ get: vi.fn(), put: vi.fn() }));
vi.mock('@iconicedu/web/lib/api/http-client', () => ({
  createApiClient: () => ({ get, put }),
}));
vi.mock('@iconicedu/web/lib/supabase/client', () => ({
  createSupabaseBrowserClient: () => ({}),
}));

beforeEach(() => vi.clearAllMocks());

it('keeps the log longer when someone who may chooses it', async () => {
  get.mockResolvedValue({ keepYears: null, canEdit: true, updatedAt: null });
  put.mockResolvedValue({
    keepYears: 10,
    canEdit: true,
    updatedAt: '2026-12-21T00:00:00Z',
  });
  render(<AuditRetention orgId="org-1" />);

  const select = await screen.findByLabelText('Keep the audit log for');
  expect(select).toHaveValue('');
  fireEvent.change(select, { target: { value: '10' } });
  expect(await screen.findByText('Saved')).toBeInTheDocument();
  expect(put).toHaveBeenCalledWith('/audit/org-1/retention', { keepYears: 10 });
  expect(select).toHaveValue('10');
});

it('goes back to the minimum', async () => {
  get.mockResolvedValue({ keepYears: 15, canEdit: true, updatedAt: null });
  put.mockResolvedValue({ keepYears: null, canEdit: true, updatedAt: null });
  render(<AuditRetention orgId="org-1" />);
  fireEvent.change(await screen.findByLabelText('Keep the audit log for'), {
    target: { value: '' },
  });
  expect(await screen.findByText('Saved')).toBeInTheDocument();
  expect(put).toHaveBeenCalledWith('/audit/org-1/retention', { keepYears: null });
});

it('shows the choice to readers who may not change it', async () => {
  get.mockResolvedValue({ keepYears: 7, canEdit: false, updatedAt: null });
  render(<AuditRetention orgId="org-1" />);
  expect(await screen.findByLabelText('Keep the audit log for')).toBeDisabled();
  expect(screen.getByText(/needs the General settings permission/)).toBeInTheDocument();
});
