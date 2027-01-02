import type { TextIndex } from "../../../life/reading/text-index";
import type { Spot, Target } from "../../../life/reading/types";
import type { ReaderSettings } from "./settings";

// What the stage turns: sheets, each with one opening of the book (one page, or two side by side). A text and a PDF make
// theirs differently (`text-paper.ts`, `pdf-paper.ts`); the stage knows neither.

/** The `n`-th opening of a section. In a PDF the section is its first page, and `n` is 0. */
export interface Opening {
  s: number;
  n: number;
}

export interface Sheet {
  readonly el: HTMLElement;
  /** What it shows; null before the first time and after the layout has changed. */
  at: Opening | null;
}

export interface Box {
  width: number;
  height: number;
  /** What the bars and the phone's edges take. */
  top: number;
  bottom: number;
  /** Two pages are shown. */
  double: boolean;
}

export interface Paper {
  sheet(): Sheet;
  /**
   * Takes a new size or look. Every sheet has to be opened again after it. `read` is the one that is looked at: its text stays in the page,
   * and with it what the person is selecting there.
   */
  layout(box: Box, settings: ReaderSettings, read: Sheet): void;
  /** Shows the opening with a place. */
  open(sheet: Sheet, target: Target): Promise<Opening>;
  /** Shows the opening after another one, or the one before; null at an end of the book. At once when all it needs is here. */
  step(sheet: Sheet, from: Opening, by: 1 | -1): Opening | null | Promise<Opening | null>;
  /** Shows what another sheet does. */
  mirror(sheet: Sheet, as: Sheet): void;
  /** The first place of what a sheet shows, and the first one after it. */
  from(sheet: Sheet): Spot;
  to(sheet: Sheet): Spot;
  /** How far a place is into its section, 0 to 1, for a sheet that shows it. */
  inside(sheet: Sheet, spot: Spot): number;
  /** Openings of the section after this one; null where sections are pages. */
  left(sheet: Sheet): number | null;
  /** The words of every section on a sheet. */
  texts(sheet: Sheet): { s: number; index: TextIndex }[];
  close(): void;
}
