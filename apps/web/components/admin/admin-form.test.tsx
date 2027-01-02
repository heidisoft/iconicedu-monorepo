import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import {
  AdminField,
  AdminFormActions,
  AdminFormStatus,
  AdminNativeCheckbox,
  AdminNativeSelect,
  AdminSubmitButton,
  AdminSwitchField,
  AdminToggleField,
} from './admin-form';

afterEach(cleanup);

describe('admin form kit', () => {
  it('labels the control by id and keeps the label text free of the required marker', () => {
    render(
      <AdminField id="email" label="Email" required description="Used to sign in.">
        <input id="email" />
      </AdminField>,
    );
    const input = screen.getByLabelText('Email');
    expect(input.id).toBe('email');
    expect(screen.getByText('Email')).toHaveAttribute('data-required', 'true');
    expect(screen.getByText('Used to sign in.')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('marks the field invalid and announces its error', () => {
    render(
      <AdminField id="title" label="Title" error="Title is required.">
        <input id="title" />
      </AdminField>,
    );
    expect(screen.getByRole('alert')).toHaveTextContent('Title is required.');
    expect(screen.getByRole('group')).toHaveAttribute('data-invalid', 'true');
    // The control itself is outlined and points at its error.
    const input = screen.getByLabelText('Title');
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input).toHaveAccessibleDescription('Title is required.');
  });

  it('leaves the control alone when there is no error', () => {
    render(
      <AdminField id="title" label="Title">
        <input id="title" aria-describedby="hint" />
      </AdminField>,
    );
    const input = screen.getByLabelText('Title');
    expect(input).not.toHaveAttribute('aria-invalid');
    expect(input).toHaveAttribute('aria-describedby', 'hint');
  });

  it('labels checkboxes and switches beside their control', () => {
    render(
      <>
        <AdminToggleField id="closed" label="Legacy balance closed">
          <AdminNativeCheckbox id="closed" />
        </AdminToggleField>
        <AdminSwitchField id="manual" label="Accept manual payments" description="Off">
          <input id="manual" type="checkbox" role="switch" />
        </AdminSwitchField>
        <AdminField id="option" label="Payment option">
          <AdminNativeSelect id="option">
            <option>Pay after</option>
          </AdminNativeSelect>
        </AdminField>
      </>,
    );
    expect(screen.getByLabelText('Legacy balance closed')).toHaveAttribute(
      'type',
      'checkbox',
    );
    expect(screen.getByLabelText('Accept manual payments')).toHaveAttribute(
      'role',
      'switch',
    );
    expect(screen.getByLabelText('Payment option').tagName).toBe('SELECT');
  });

  it('disables the submit button and shows its pending label while saving', () => {
    const { rerender } = render(
      <AdminFormActions>
        <AdminSubmitButton pendingLabel="Saving…">Save</AdminSubmitButton>
      </AdminFormActions>,
    );
    const button = screen.getByRole('button', { name: 'Save' });
    expect(button).toHaveAttribute('type', 'submit');
    expect(button).toBeEnabled();

    rerender(
      <AdminFormActions>
        <AdminSubmitButton pending pendingLabel="Saving…">
          Save
        </AdminSubmitButton>
      </AdminFormActions>,
    );
    const pending = screen.getByRole('button', { name: 'Saving…' });
    expect(pending).toBeDisabled();
    expect(pending).toHaveAttribute('aria-busy', 'true');
  });

  it('reports a form error as an alert and a confirmation as a status', () => {
    const { rerender, container } = render(<AdminFormStatus />);
    expect(container).toBeEmptyDOMElement();

    rerender(<AdminFormStatus error="Could not save." notice="Saved." />);
    expect(screen.getByRole('alert')).toHaveTextContent('Could not save.');
    expect(screen.getByRole('status')).toHaveTextContent('Saved.');
  });
});
