export type ServiceError = { status: number; code: string; message: string };

export type Result<T> = { ok: true; value: T } | { ok: false; error: ServiceError };

export function fail(status: number, code: string, message: string): { ok: false; error: ServiceError } {
  return { ok: false, error: { status, code, message } };
}

export function ok<T>(value: T): { ok: true; value: T } {
  return { ok: true, value };
}
