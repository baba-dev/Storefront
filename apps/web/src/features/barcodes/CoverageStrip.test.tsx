import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CoverageStrip, barcodeStripBars } from './CoverageStrip';

const segs = [
  { id: 'ok' as const, label: 'have a code', count: 60 },
  { id: 'missing' as const, label: 'have no code', count: 30 },
  { id: 'legacy' as const, label: 'use a legacy code', count: 10 },
  { id: 'problem' as const, label: 'need a look', count: 0 },
];
afterEach(() => vi.unstubAllGlobals());

describe('barcodeStripBars', () => {
  it('is deterministic, inside the width and never overlapping', () => {
    const a = barcodeStripBars(1000); const b = barcodeStripBars(1000);
    expect(a).toEqual(b); expect(a.length).toBeGreaterThan(10);
    for (let i = 0; i < a.length; i++) {
      expect(a[i]!.x).toBeGreaterThanOrEqual(0); expect(a[i]!.x + a[i]!.w).toBeLessThanOrEqual(1000.0001);
      if (i) expect(a[i]!.x).toBeGreaterThanOrEqual(a[i - 1]!.x + a[i - 1]!.w - 0.0001);
    }
  });
});

describe('CoverageStrip', () => {
  it('states every count in words for screen readers; the picture is never the only source', () => {
    render(<CoverageStrip segments={segs} total={100} />);
    const img = screen.getByRole('img');
    expect(img).toHaveAccessibleName(/60 have a code.*30 have no code.*10 use a legacy code/i);
    expect(img.getAttribute('aria-label')).not.toMatch(/need a look/); // zero-count segments are left out
  });
  it('sizes segments in proportion to their counts and leaves out empty ones', () => {
    const { container } = render(<CoverageStrip segments={segs} total={100} />);
    const widths = [...container.querySelectorAll('[data-segment]')].map((n) => [n.getAttribute('data-segment'), Number(n.getAttribute('data-width'))]);
    expect(widths).toEqual([['ok', 600], ['missing', 300], ['legacy', 100]]);
  });
  it('an empty catalog renders a neutral strip, not a divide-by-zero', () => {
    const { container } = render(<CoverageStrip segments={[]} total={0} />);
    expect(container.querySelector('[data-segment]')).toBeNull(); expect(screen.getByRole('img')).toBeInTheDocument();
  });
  it('each legend entry is a keyboard-reachable button that selects its segment', async () => {
    const onSelect = vi.fn(); render(<CoverageStrip segments={segs} total={100} onSelect={onSelect} />);
    await userEvent.setup().click(screen.getByRole('button', { name: /30 have no code/i }));
    expect(onSelect).toHaveBeenCalledWith('missing');
    expect(screen.queryByRole('button', { name: /need a look/i })).toBeNull();
  });
  it('while generating, a sweep marks the progress edge and the not-yet-done part is dimmed', () => {
    const { container } = render(<CoverageStrip segments={segs} total={100} scan={{ done: 25, total: 100 }} />);
    expect(container.querySelector('.sf-strip-sweep')).not.toBeNull();
    expect(container.querySelector('.sf-strip-pending')).toHaveStyle({ width: '75%' });
  });
  it('with reduced motion the progress still shows but the sweep is not drawn', () => {
    vi.stubGlobal('matchMedia', (q: string) => ({ matches: q.includes('reduce'), media: q, addEventListener: () => undefined, removeEventListener: () => undefined }));
    const { container } = render(<CoverageStrip segments={segs} total={100} scan={{ done: 25, total: 100 }} />);
    expect(container.querySelector('.sf-strip-sweep')).toBeNull();
    expect(container.querySelector('.sf-strip-pending')).toHaveStyle({ width: '75%' });
  });
});
