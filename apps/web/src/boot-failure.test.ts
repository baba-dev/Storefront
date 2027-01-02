import { afterEach, describe, expect, it, vi } from 'vitest';
import { showLoadFailure } from './boot-failure';

afterEach(() => { document.body.innerHTML = ''; vi.restoreAllMocks(); });

describe('showLoadFailure', () => {
  it('replaces the root with an accessible message and a reload button', () => {
    document.body.innerHTML = '<div id="root">blank</div>';
    showLoadFailure();
    expect(document.getElementById('root')!.querySelector('[role="alert"]')!.textContent).toContain('Could not load the app');
    const reload = vi.fn();
    vi.stubGlobal('location', { ...window.location, reload });
    document.querySelector('button')!.click();
    expect(reload).toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});
