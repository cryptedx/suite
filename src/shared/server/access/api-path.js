const API_RAW = /^\/api(\/|\?|#|$)/i;
const API_PATH = /^\/api(\/|$)/i;

export const isApiRequest = (rawUrl, pathname) => API_RAW.test(String(rawUrl ?? '')) || API_PATH.test(String(pathname ?? ''));

// Der Pfad, wie ihn die Router sehen. null: kein gewöhnlicher Pfad, die Anfrage wird abgelehnt.
export function requestPathname(raw) {
  const url = String(raw ?? '');
  if (!url.startsWith('/') || url.startsWith('//') || url.split(/[?#]/, 1)[0].includes('\\')) return null;
  try {
    const u = new URL(url, 'http://localhost');
    return u.origin === 'http://localhost' ? u.pathname : null;
  } catch { return null; }
}
