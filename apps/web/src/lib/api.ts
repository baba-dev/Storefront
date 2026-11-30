/**
 * Authenticated same-origin API client.
 * Intentionally never accepts absolute URLs or stores credentials in browser storage.
 * PR-A supplies real session/CSRF endpoints; PR-B wires request usage into views.
 */
export class StorefrontApiError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status: number,
    readonly details: unknown = null
  ) { super(message); this.name = 'StorefrontApiError'; }
}
type ApiOptions = {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  json?: unknown;
  csrfToken?: string;
  signal?: AbortSignal;
  idempotencyKey?: string;
};

export async function apiRequest<T>(path: string, options: ApiOptions = {}): Promise<T> {
  if (!path.startsWith('/api/v1/') || path.startsWith('//')) {
    throw new Error('API path must start with /api/v1/');
  }
  const headers: Record<string,string> = { Accept: 'application/json' };
  if (options.json !== undefined) headers['Content-Type'] = 'application/json';
  if (options.csrfToken) headers['X-CSRF-Token'] = options.csrfToken;
  if (options.idempotencyKey) headers['Idempotency-Key'] = options.idempotencyKey;
  let response: Response;
  try {
    response = await fetch(path, {
      method: options.method ?? 'GET', headers, credentials: 'same-origin',
      body: options.json === undefined ? undefined : JSON.stringify(options.json),
      signal: options.signal,
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error;
    throw new StorefrontApiError('NETWORK_UNAVAILABLE', 'Unable to reach Storefront. Your connection may be offline.', 0);
  }
  const payload: unknown = response.status === 204 ? null : await response.json().catch(() => null);
  if (!response.ok) {
    const error = payload && typeof payload === 'object' && 'error' in payload
      ? (payload as {error?: {code?:string;message?:string;details?:unknown}}).error : undefined;
    throw new StorefrontApiError(
      error?.code ?? 'HTTP_'+response.status,
      error?.message ?? ('Request failed ('+response.status+')'),
      response.status, error?.details
    );
  }
  return payload as T;
}
