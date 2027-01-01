import type { Rec } from './rec';

/** A record as this device holds it. */
export interface Entry {
  rec: Rec;
}

export const keyOf = (rec: Pick<Rec, 'k' | 'id'>): string => `${rec.k}/${rec.id}`;

/** JSON with sorted keys, so that equal contents are equal texts. */
export function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map((item) => canonical(item ?? null)).join(',')}]`;
  if (typeof value !== 'object' || value === null) return JSON.stringify(value) ?? 'null';
  const fields = Object.entries(value)
    .filter(([, field]) => field !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([name, field]) => `${JSON.stringify(name)}:${canonical(field)}`);
  return `{${fields.join(',')}}`;
}
