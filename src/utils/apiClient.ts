import { getActiveLanguage } from './i18n';

export const DEFAULT_CLIENT_FETCH_TIMEOUT_MS = 35_000;

export function isAbortOrTimeoutError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { name?: string; message?: string };
  const msg = String(e.message ?? '').toLowerCase();
  return (
    e.name === 'AbortError' ||
    e.name === 'TimeoutError' ||
    msg.includes('timed out') ||
    msg.includes('timeout') ||
    msg.includes('aborted')
  );
}

export async function fetchWithTimeout(
  input: RequestInfo | URL,
  init: RequestInit = {},
  timeoutMs = DEFAULT_CLIENT_FETCH_TIMEOUT_MS
): Promise<Response> {
  const controller = new AbortController();
  const externalSignal = init.signal;

  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort();
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  const timer = globalThis.setTimeout(() => {
    controller.abort();
  }, timeoutMs);

  const headers = new Headers(init.headers);
  if (!headers.has('x-radahn-lang')) {
    headers.set('x-radahn-lang', getActiveLanguage());
  }

  try {
    return await fetch(input, {
      ...init,
      headers,
      signal: controller.signal,
    });
  } finally {
    globalThis.clearTimeout(timer);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}

export async function fetchJsonWithTimeout<T = Record<string, unknown>>(
  input: RequestInfo | URL,
  init: RequestInit = {},
  timeoutMs = DEFAULT_CLIENT_FETCH_TIMEOUT_MS
): Promise<{ res: Response; data: T }> {
  const res = await fetchWithTimeout(input, init, timeoutMs);
  const data = (await res.json()) as T;
  return { res, data };
}
