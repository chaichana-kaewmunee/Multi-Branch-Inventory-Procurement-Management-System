import { useQuery } from '@tanstack/react-query';
import { useAuthStore } from './auth';

export type HealthData = {
  status: string;
  database: string;
  latencyMs: number;
};

export type ApiSuccess<T> = { success: true; data: T };
export type ApiError = { success: false; error: { code: string; message: string } };
export type ApiResponse<T> = ApiSuccess<T> | ApiError;

export class ApiClientError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export async function apiRequest<T>(
  path: string,
  init: RequestInit = {},
): Promise<T> {
  const method = (init.method ?? 'GET').toUpperCase();
  const headers = new Headers(init.headers);
  if (!headers.has('content-type') && init.body !== undefined) {
    headers.set('content-type', 'application/json');
  }

  const { user, activeOrganizationId } = useAuthStore.getState();
  if (activeOrganizationId && !headers.has('x-active-organization')) {
    headers.set('x-active-organization', activeOrganizationId);
  }
  const csrfToken = user?.csrfToken;
  if (csrfToken && !['GET', 'HEAD', 'OPTIONS'].includes(method)) {
    headers.set('x-csrf-token', csrfToken);
  }

  const res = await fetch(path, {
    ...init,
    method,
    headers,
    credentials: 'include',
  });

  const json = (await res.json()) as ApiResponse<T>;
  if (!res.ok || !json.success) {
    const err = !json.success ? json.error : { code: 'HTTP_ERROR', message: res.statusText };
    if (res.status === 401) {
      useAuthStore.getState().clear();
    }
    throw new ApiClientError(res.status, err.code, err.message);
  }
  return json.data;
}

async function fetchApi<T>(path: string): Promise<ApiResponse<T>> {
  const response = await fetch(path, { credentials: 'include' });
  return (await response.json()) as ApiResponse<T>;
}

export function useHealth() {
  return useQuery({
    queryKey: ['health'],
    queryFn: () => fetchApi<HealthData>('/health'),
    refetchInterval: 10_000,
  });
}
