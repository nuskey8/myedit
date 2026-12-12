import { Facet } from "@codemirror/state";
import type { UrlResolver } from "../types.ts";

export const resolveUrlFacet = Facet.define<UrlResolver, UrlResolver | undefined>({
  combine: (values) => values[values.length - 1],
});

function decodeCodePoint(value: string, radix: number): string {
  const code = Number.parseInt(value, radix);
  return code <= 0x10ffff ? String.fromCodePoint(code) : "\ufffd";
}

export function sanitizeHref(rawUrl: string, allowCustomScheme = false): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  // Account for numeric character references when checking the scheme.
  const decoded = trimmed
    .replace(/&amp;/gi, "&")
    .replace(/&#x([0-9a-f]+);?/gi, (_, hex: string) => decodeCodePoint(hex, 16))
    .replace(/&#(\d+);?/g, (_, dec: string) => decodeCodePoint(dec, 10));
  // Strip ASCII control characters and whitespace that browsers ignore in schemes
  let normalized = "";
  for (let i = 0; i < decoded.length; i++) {
    const code = decoded.charCodeAt(i);
    if (code > 0x20 && code !== 0x7f) {
      normalized += decoded[i];
    }
  }
  if (!/^[a-zA-Z][a-zA-Z\d+.-]*:/.test(normalized)) return trimmed;
  const allowed = allowCustomScheme
    ? !/^(?:javascript|vbscript|data):/i.test(normalized)
    : /^(?:https?|mailto|tel):/i.test(normalized);
  return allowed ? trimmed : null;
}

export function resolveLinkUrl(rawUrl: string, resolveUrl?: UrlResolver): string | null {
  const original = rawUrl.trim();
  const resolved = resolveUrl?.(original) ?? original;
  return sanitizeHref(resolved, resolved.trim() !== original);
}
