import { useQuery } from '@tanstack/react-query';

export type HealthData = {
  status: string;
  database: string;
  latencyMs: number;
};

export type ApiSuccess<T> = { success: true; data: T };
export type ApiError = { success: false; error: { code: string; message: string } };
export type ApiResponse<T> = ApiSuccess<T> | ApiError;

async function fetchApi<T>(path: string): Promise<ApiResponse<T>> {
  const response = await fetch(path);
  return (await response.json()) as ApiResponse<T>;
}

export function useHealth() {
  return useQuery({
    queryKey: ['health'],
    queryFn: () => fetchApi<HealthData>('/health'),
    refetchInterval: 10_000,
  });
}
