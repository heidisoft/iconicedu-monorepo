import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { PermissionFieldset } from './permission-fieldset';

describe('PermissionFieldset', () => {
  it('leaves the editor alone when the action is allowed', () => {
    render(
      <PermissionFieldset allowed reason="Read only.">
        <button type="button">Save</button>
      </PermissionFieldset>,
    );
    expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled();
    expect(screen.queryByText('Read only.')).toBeNull();
  });

  it('disables every control inside and says why', () => {
    render(
      <PermissionFieldset
        allowed={false}
        reason="Your role can view tests but not change them."
      >
        <input aria-label="Title" />
        <button type="button">Save</button>
      </PermissionFieldset>,
    );
    expect(
      screen.getByText('Your role can view tests but not change them.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    expect(screen.getByRole('textbox', { name: 'Title' })).toBeDisabled();
  });
});
