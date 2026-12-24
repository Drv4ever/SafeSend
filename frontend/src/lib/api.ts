const rawBaseUrl = (import.meta.env.VITE_API_URL as string | undefined)?.trim();

/**
 * Normalized backend origin for Socket.io (undefined in local dev so Vite proxies same-origin /socket.io).
 */
export const SOCKET_URL = rawBaseUrl ? rawBaseUrl.replace(/\/+$/, '') : undefined;

/**
 * Builds a backend API URL.
 * - Production (VITE_API_URL set): `https://your-backend.up.railway.app/transfer`
 * - Local dev (VITE_API_URL unset): `/api/transfer` (proxied by Vite to http://localhost:3000)
 */
export function apiUrl(path: string): string {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  if (SOCKET_URL) {
    return `${SOCKET_URL}${normalizedPath}`;
  }
  return `/api${normalizedPath}`;
}
