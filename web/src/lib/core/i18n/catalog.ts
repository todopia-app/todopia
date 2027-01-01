// The types of the UI's words (localization spec §6.2, ADR 0098). A key is the English text itself: a `t` or `tx` text, a `tc`
// `context|text`, a `tn` `one|other` or a `tk` list of search words. `keys.gen.ts` lists the keys the code uses.

/** The forms of a plural entry: exactly the categories `Intl.PluralRules` has for the language (Russian: one, few, many, other). */
export type PluralEntry = Partial<Record<Intl.LDMLPluralRule, string>>;

/** A language's words: a text key's entry is its text, a plural key's entry its forms. A missing entry shows the English. */
export type Catalog = Readonly<Record<string, string | PluralEntry>>;

/** What the extractor knows of a key (`keys.gen.ts`). */
export interface KeyInfo {
  /** `text` (t, tx, tc), `plural` (tn) or `words` (tk: the palette's search words, comma-separated). */
  readonly kind: "text" | "plural" | "words";
  /** A file that shows it, relative to `src/`: where to look for its meaning. */
  readonly in: string;
}

/** The names of the `{name}` placeholders in a text, read from its literal type. */
export type Names<S extends string> = S extends `${string}{${infer N}}${infer Rest}` ? N | Names<Rest> : never;

/** The arguments after a text: its placeholders' values when it has any (`Skip`: filled by the API, `tn`'s `n`). */
export type ParamsArg<S extends string, Skip extends string = never> = [Exclude<Names<S>, Skip>] extends [never]
  ? []
  : [params: { readonly [P in Exclude<Names<S>, Skip>]: string | number }];
