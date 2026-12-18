export async function parseJsonResponse<T = unknown>(res: Response): Promise<T> {
  const contentType = res.headers.get('content-type') || '';
  const text = await res.text();
  const trimmed = text.trim();

  if (!trimmed) {
    if (!res.ok) {
      throw new Error(`Request failed with HTTP ${res.status} (${res.statusText || 'empty response'}).`);
    }
    return {} as T;
  }

  if (
    trimmed.startsWith('<!DOCTYPE') ||
    trimmed.startsWith('<!doctype') ||
    trimmed.startsWith('<html') ||
    trimmed.startsWith('<')
  ) {
    throw new Error(
      `Backend API route returned HTML instead of JSON (HTTP ${res.status}). If hosted on Vercel, redeploy with the /api serverless function & vercel.json enabled.`,
    );
  }

  try {
    return JSON.parse(trimmed) as T;
  } catch {
    const preview = contentType ? `${contentType}: ` : '';
    throw new Error(
      `Invalid JSON response from API (${preview}HTTP ${res.status}).`,
    );
  }
}
