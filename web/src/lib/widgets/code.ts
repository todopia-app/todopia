/** The digits of a typed or pasted code: `123 456`, `123-456` and ` 123456 ` all become `123456` (at most 6). */
export function normalizeCode(raw: string): string {
  return raw.replace(/\D/g, "").slice(0, 6);
}
