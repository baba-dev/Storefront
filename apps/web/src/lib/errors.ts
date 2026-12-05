import { StorefrontApiError } from './api';

export type ErrorKind = 'auth' | 'forbidden' | 'conflict' | 'validation' | 'rate' | 'unavailable' | 'offline' | 'not_found' | 'unknown';
export type FriendlyError = { kind: ErrorKind; title: string; message: string; retryable: boolean; code: string; fieldErrors: Record<string, string>; details: unknown };

/** Map any thrown value to calm, actionable UI copy. Never exposes raw server internals. */
export function describeError(error: unknown): FriendlyError {
  if (!(error instanceof StorefrontApiError)) {
    return { kind: 'unknown', title: 'Something went wrong', message: 'An unexpected problem occurred. Try again.', retryable: true, code: 'UNKNOWN', fieldErrors: {}, details: null };
  }
  const base = { code: error.code, fieldErrors: extractFieldErrors(error.details), details: error.details };
  if (error.status === 0) return { ...base, kind: 'offline', title: 'You appear to be offline', message: 'We could not reach Storefront. Check your connection and try again.', retryable: true };
  if (error.status === 401) return { ...base, kind: 'auth', title: 'Session expired', message: 'Please sign in again to continue.', retryable: false };
  if (error.code === 'STORAGE_UNAVAILABLE') return { ...base, kind: 'unavailable', title: 'Photo storage isn\'t available', message: 'This server has not been set up for photo uploads yet. Ask your administrator to enable media storage.', retryable: false };
  if (error.status === 403 && /limit reached/i.test(error.message)) return { ...base, kind: 'forbidden', title: 'Plan limit reached', message: `${error.message.replace(/\.$/, '')}. Review your plan under Settings → Plan.`, retryable: false };
  if (error.status === 403) return { ...base, kind: 'forbidden', title: 'Not permitted', message: error.message || 'Your role does not allow this action. Ask a manager or the account owner.', retryable: false };
  if (error.status === 404) return { ...base, kind: 'not_found', title: 'Not found', message: 'That record no longer exists or you do not have access to it.', retryable: false };
  if (error.code === 'PAYABLE_CHANGED') return {...base,kind:'conflict',title:'Payable amount changed',message:'The server did not record this sale. Verify any cash or external payment already received and reconcile the saved payment reference before starting a new sale.',retryable:false};
  if (error.status === 409) {
    const stock = error.code === 'STOCK_CONFLICT';
    const closed = error.code === 'SESSION_CLOSED';
    return {
      ...base, kind: 'conflict',
      title: stock ? 'Stock changed' : closed ? 'Register session closed' : 'Conflict',
      message: stock ? 'Some items are no longer available in the requested quantity. Review the cart and try again.' : closed ? 'This register session has been closed. Open a new session to keep selling.' : error.message,
      retryable: false,
    };
  }
  if (error.status === 422 || error.status === 400) return { ...base, kind: 'validation', title: 'Please check the details', message: error.message || 'Some fields need attention.', retryable: false };
  if (error.status === 429) return { ...base, kind: 'rate', title: 'Too many requests', message: 'You are going a little fast. Wait a moment, then retry.', retryable: true };
  if (error.status === 501) return { ...base, kind: 'unavailable', title: 'Service not available yet', message: 'This part of the Storefront API is not enabled in this environment.', retryable: true };
  if (error.status >= 500) return { ...base, kind: 'unavailable', title: 'Storefront is having trouble', message: 'The service is temporarily unavailable. Your work on screen is safe — retry in a moment.', retryable: true };
  return { ...base, kind: 'unknown', title: 'Request failed', message: error.message, retryable: true };
}

function extractFieldErrors(details: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!Array.isArray(details)) return out;
  for (const item of details) {
    if (item && typeof item === 'object') {
      const rec = item as { path?: unknown; field?: unknown; message?: unknown };
      const key = Array.isArray(rec.path) ? rec.path.join('.') : typeof rec.field === 'string' ? rec.field : typeof rec.path === 'string' ? rec.path : null;
      if (key && typeof rec.message === 'string') out[key] = rec.message;
    }
  }
  return out;
}
