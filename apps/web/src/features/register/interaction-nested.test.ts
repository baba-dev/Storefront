import { afterEach, describe, expect, it } from 'vitest';
import { nestedDialogOpen } from './interaction';

const dialog = () => { const d = document.createElement('div'); d.setAttribute('role', 'dialog'); d.setAttribute('aria-modal', 'true'); document.body.append(d); return d; };
afterEach(() => { document.body.innerHTML = ''; });

describe('nestedDialogOpen', () => {
  it('is false with no dialog or just one', () => {
    expect(nestedDialogOpen()).toBe(false); dialog(); expect(nestedDialogOpen()).toBe(false);
  });
  it('is true when a second modal dialog (a confirmation over a form) is stacked on the first', () => {
    dialog(); const top = dialog(); expect(nestedDialogOpen()).toBe(true);
    top.remove(); expect(nestedDialogOpen()).toBe(false);
  });
});
