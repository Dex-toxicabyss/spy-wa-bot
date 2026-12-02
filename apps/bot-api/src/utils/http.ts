export interface FetchJsonResult<T> {
  ok: true;
  data: T;
  status: number;
}

export interface FetchJsonError {
  ok: false;
  error: string;
  status?: number;
}

export async function safeFetchJson<T>(
  url: string,
  options?: RequestInit & { timeoutMs?: number },
): Promise<FetchJsonResult<T> | FetchJsonError> {
  const timeoutMs = options?.timeoutMs ?? 5000;
  try {
    const response = await fetch(url, {
      ...options,
      headers: {
        'User-Agent': 'SPY-WA-Bot/1.0 (Meta-Cloud-API-v21)',
        Accept: 'application/json',
        ...options?.headers,
      },
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (!response.ok) {
      return {
        ok: false,
        status: response.status,
        error: `HTTP ${response.status} ${response.statusText}`,
      };
    }

    const data = (await response.json()) as T;
    return { ok: true, data, status: response.status };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Network error',
    };
  }
}
