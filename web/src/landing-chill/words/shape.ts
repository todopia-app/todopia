import type { en } from "./en";

/** The shape of the English words with any text in it: a missing one does not compile. */
type Shape<T> = T extends string ? string : T extends number ? number : T extends boolean ? boolean : { readonly [K in keyof T]: Shape<T[K]> };
/** A row of the table of levels says yes, no or how much. */
type Row = readonly [what: string, chill: boolean | string, full: boolean | string];
type English = Shape<typeof en>;
type Price = English["price"];
export type Words = Omit<English, "price"> & { readonly price: Omit<Price, "levels"> & { readonly levels: Omit<Price["levels"], "rows"> & { readonly rows: readonly Row[] } } };
