import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { BarcodeSvg, buildStandaloneBarcodeSvg } from './BarcodeSvg';

describe('BarcodeSvg & standalone vector export', () => {
  it('renders EAN-13 vector bars by default and pads < 13 digit numeric inputs', () => {
    const { container } = render(<BarcodeSvg value="42" />);
    const svg = screen.getByRole('img', { name: /EAN13/i });
    expect(svg).toBeTruthy();
    expect(svg.getAttribute('aria-label')).toMatch(/000000000042/);
    expect(container.querySelectorAll('rect').length).toBeGreaterThan(20);
  });

  it('builds a valid standalone XML SVG for download', () => {
    const raw = buildStandaloneBarcodeSvg('8901234567890', {
      title: 'Arabica House Roast',
      sku: 'COF-ARB-250',
      priceLabel: '₹450.00',
    });
    expect(raw.startsWith('<?xml version="1.0"')).toBe(true);
    expect(raw).toContain('Arabica House Roast');
    expect(raw).toContain('SKU: COF-ARB-250');
    expect(raw).toContain('<rect ');
  });
});
