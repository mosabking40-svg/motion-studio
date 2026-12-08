/**
 * Shared safe JSON response reader for Cloudflare Pages API calls across Track-A & Track-B.
 * Reads raw text first so HTML error/fallback pages (`<!DOCTYPE ...`) produce clear Arabic
 * diagnostics naming the endpoint & HTTP status rather than raw `Unexpected token '<'`.
 */
export async function safeReadJsonResponse<T = unknown>(
  res: Response,
  endpointLabel: string,
): Promise<T> {
  const rawText = await res.text();
  const trimmed = rawText.trim();

  if (/^<!doctype\b|^<html\b/i.test(trimmed)) {
    throw new Error(
      `أرجع الخادم صفحة HTML بدلاً من JSON من ${endpointLabel} (HTTP ${res.status || 200}) — تحقق من نشر Cloudflare Pages Functions وتوفّر المسار.`,
    );
  }

  if (!trimmed) {
    throw new Error(
      `استجابة فارغة من الخادم عند الاتصال بـ ${endpointLabel} (HTTP ${res.status}).`,
    );
  }

  try {
    return JSON.parse(trimmed) as T;
  } catch {
    throw new Error(
      `استجابة غير صالحة (ليست JSON) من ${endpointLabel} (HTTP ${res.status}): ${trimmed.slice(0, 120)}`,
    );
  }
}
