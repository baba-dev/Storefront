import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { WizardShell } from './WizardShell';

const steps = [{ id: 'business', label: 'Business' }, { id: 'tax', label: 'Tax' }, { id: 'products', label: 'Products' }] as const;
const view = (over: Partial<Parameters<typeof WizardShell>[0]> = {}) => {
  const onSkipAll = vi.fn();
  render(<MemoryRouter><WizardShell steps={[...steps]} current="tax" doneIds={['business']} emailVerified email="o@x.test" onSkipAll={onSkipAll} {...over}><p>body</p></WizardShell></MemoryRouter>);
  return { onSkipAll };
};

describe('WizardShell', () => {
  it('marks the current step and done steps in the progress list', () => {
    view();
    const list = screen.getByRole('list', { name: 'Setup progress' });
    expect(list.querySelector('[aria-current="step"]')).toHaveTextContent('Tax');
    expect(list.querySelector('[data-done="true"]')).toHaveTextContent('Business');
    expect(screen.getByText('body')).toBeInTheDocument();
  });
  it('shows a quiet verify chip only while the email is unverified', () => {
    view({ emailVerified: false });
    expect(screen.getByText(/Verify o@x\.test/)).toBeInTheDocument();
  });
  it('has no verify chip once verified', () => {
    view();
    expect(screen.queryByText(/Verify o@x\.test/)).not.toBeInTheDocument();
  });
  it('skips the whole setup from the header', async () => {
    const { onSkipAll } = view();
    await userEvent.click(screen.getByRole('button', { name: 'Skip setup' }));
    expect(onSkipAll).toHaveBeenCalledTimes(1);
  });
});
