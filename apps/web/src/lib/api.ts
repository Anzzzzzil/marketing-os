/**
 * Thin client for the MARKETING OS API. Every request carries the caller's
 * identity (a Supabase session token, or the demo user id in demo mode);
 * the API decides what that person may see and do.
 */
import { supabase } from './supabase';

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public field?: string,
    /** Machine-readable code from the API (e.g. "stale_content"), when given. */
    public code?: string,
  ) {
    super(message);
  }
}

export interface ApiIdentity {
  demoUserId?: string;
}

async function authHeaders(identity: ApiIdentity): Promise<Record<string, string>> {
  if (supabase) {
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token;
    return token ? { Authorization: `Bearer ${token}` } : {};
  }
  return identity.demoUserId ? { 'x-demo-user': identity.demoUserId } : {};
}

const FRIENDLY: Record<number, string> = {
  401: 'Your session has ended. Please sign in again.',
  403: "You don't have permission to do that.",
  404: 'That item could not be found. It may have been removed.',
  413: 'That file is too large.',
  500: 'Something went wrong on our side. Please try again.',
};

export async function apiRequest<T>(
  identity: ApiIdentity,
  path: string,
  init: { method?: string; body?: unknown; form?: FormData } = {},
): Promise<T> {
  const headers: Record<string, string> = await authHeaders(identity);
  let body: BodyInit | undefined;
  if (init.form) {
    body = init.form;
  } else if (init.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(init.body);
  }

  let res: Response;
  try {
    res = await fetch(path, { method: init.method ?? 'GET', headers, body });
  } catch {
    throw new ApiError(0, "Can't reach the server. Check that the API is running (npm run dev) and try again.");
  }

  if (res.status === 204) return undefined as T;
  const data = (await res.json().catch(() => null)) as { message?: string; field?: string; error?: string } | null;
  if (!res.ok) {
    throw new ApiError(res.status, data?.message ?? FRIENDLY[res.status] ?? `Request failed (${res.status}).`, data?.field, data?.error);
  }
  return data as T;
}

/**
 * Download a file the API generates (e.g. a report export). The request
 * carries the caller's identity like every other API call, so links can't
 * be shared or guessed.
 */
export async function apiDownload(identity: ApiIdentity, path: string, fallbackName: string): Promise<string> {
  const headers = await authHeaders(identity);
  let res: Response;
  try {
    res = await fetch(path, { headers });
  } catch {
    throw new ApiError(0, "Can't reach the server. Check that the API is running (npm run dev) and try again.");
  }
  if (!res.ok) {
    const data = (await res.json().catch(() => null)) as { message?: string } | null;
    throw new ApiError(res.status, data?.message ?? FRIENDLY[res.status] ?? `Download failed (${res.status}).`);
  }
  const match = /filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') ?? '');
  const name = match?.[1] ?? fallbackName;
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return name;
}

export function errorMessage(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  return 'Something went wrong. Please try again.';
}
