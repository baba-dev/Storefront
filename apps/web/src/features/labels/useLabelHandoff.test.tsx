import { renderHook } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { describe, expect, it } from 'vitest';
import { useLabelHandoff } from './useLabelHandoff';

const ids = (n: number) => Array.from({ length: n }, (_, i) => 'v' + i);
const at = (entry: string | { pathname: string; state: unknown }) => renderHook(() => useLabelHandoff(), { wrapper: ({ children }) => <MemoryRouter initialEntries={[entry as never]}>{children}</MemoryRouter> }).result.current.variantIds;

describe('useLabelHandoff', () => {
  it('accepts a full page of 200 variants from the Products page (router state)', () => {
    expect(at({ pathname: '/labels', state: { variantIds: ids(300) } })).toHaveLength(200);
    expect(at({ pathname: '/labels', state: { variantIds: ids(120) } })).toHaveLength(120);
  });
  it('keeps the shareable ?ids= link short (50)', () => {
    expect(at('/labels?ids=' + ids(120).join(','))).toHaveLength(50);
  });
});
