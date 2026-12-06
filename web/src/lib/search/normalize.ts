const ASCII = /^[^\u0080-\uFFFF]*$/;

/** Lower case, NFD, combining marks removed (`ё` = `е`, `й` = `и`, `é` = `e`). Shared by the
 *  matcher (`fuzzy.ts`) and the index (`index-core.ts`) so both agree on what a term is. */
export function normalize(s: string): string {
  // ASCII has no combining marks and nothing to decompose: skip the NFD pass (hot in snippets)
  if (ASCII.test(s)) return s.toLowerCase();
  return s.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "");
}
