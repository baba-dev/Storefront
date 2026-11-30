import type { ReactNode } from 'react';
import type { UseQueryResult } from '@tanstack/react-query';
import { Banner, Button, LoadingBlock } from '@storefront/ui';
import { describeError } from '../lib/errors';

export function ErrorPanel({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const f = describeError(error);
  return (
    <Banner tone={f.kind === 'forbidden' ? 'warn' : 'danger'} title={f.title} actions={f.retryable && onRetry ? <Button size="sm" variant="secondary" onClick={onRetry}>Try again</Button> : undefined}>
      {f.message}
    </Banner>
  );
}

/** Standard loading / error / success rendering for queries (never shows stale data as fresh on error). */
export function QueryBoundary<T>({ query, children, rows = 4, label }: { query: UseQueryResult<T>; children: (data: T) => ReactNode; rows?: number; label?: string }) {
  if (query.isPending) return <LoadingBlock rows={rows} label={label} />;
  if (query.isError) return <div style={{ padding: 16 }}><ErrorPanel error={query.error} onRetry={() => void query.refetch()} /></div>;
  return <>{children(query.data)}</>;
}
