const API_BASE = import.meta.env.VITE_API_URL || 'http://localhost:4500';

export const SOCKET_URL = API_BASE;

export function getToken(): string | null {
  return localStorage.getItem('bw_admin_token');
}

export function setToken(token: string | null) {
  if (token) localStorage.setItem('bw_admin_token', token);
  else localStorage.removeItem('bw_admin_token');
}

export async function apiFetch<T>(path: string, options: RequestInit = {}): Promise<T> {
  const token = getToken();
  const res = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(options.headers || {}),
    },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data as { error?: string }).error || `Request failed (${res.status})`);
  }
  return data as T;
}
