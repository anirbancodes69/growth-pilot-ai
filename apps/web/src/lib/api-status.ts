export type ApiStatus = 'ready' | 'degraded' | 'unreachable';

export async function getApiStatus(
  baseUrl: string,
  fetchImpl: typeof fetch = fetch,
): Promise<ApiStatus> {
  try {
    const response = await fetchImpl(new URL('/health/ready', baseUrl), {
      cache: 'no-store',
      signal: AbortSignal.timeout(3_000),
    });
    return response.ok ? 'ready' : 'degraded';
  } catch {
    return 'unreachable';
  }
}
