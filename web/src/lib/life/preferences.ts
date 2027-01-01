import type { LifeRecord } from "../core/pb/todopia/sync/v1/entities_pb";
import type { Mutation, SyncEngine } from "../sync";
import { CURRENCY_IDS, currencyFor, type CurrencyId } from "./domain/currencies";
import { latest } from "./latest";
import { createRecord, updateRecord } from "./mutations";
import { canonical } from "./records/entries";

// The few settings of the life pages, read and written without their planner: Settings opens without the pages' chunk.
// They are the documents `profile` and `settings` of the records (`records/records.ts`); `notes` names the list of new notes.

export interface LifePreferences {
  /** What Today calls the person; "" = nothing. */
  name: string;
  currency: CurrencyId;
  /** Today's scene is as it is outside; else it stays at the hour somebody chose there. */
  livingSky: boolean;
}

type Document = "profile" | "settings" | "notes";
type Records = Pick<SyncEngine, "lifeRecords">;

function rowOf({ lifeRecords }: Records, key: Document): LifeRecord | undefined {
  return latest([...lifeRecords.values()].filter((row) => row.collection === "doc" && row.key === key));
}
function read(row: LifeRecord | undefined): Record<string, unknown> {
  try {
    const d: unknown = row ? JSON.parse(row.data) : {};
    return typeof d === "object" && d !== null && !Array.isArray(d) ? (d as Record<string, unknown>) : {};
  } catch {
    return {}; // the pages report a record that cannot be read (`book.ts`)
  }
}

/** What people pay with where this device is from, until they choose. */
export const deviceCurrency = (): CurrencyId => currencyFor(typeof navigator === "undefined" ? "en" : navigator.language);

export function lifePreferences(engine: Records): LifePreferences {
  const { currency, live } = read(rowOf(engine, "settings"));
  const { name } = read(rowOf(engine, "profile"));
  // The same readings as `domain/repair.ts`, which would bring every page's words into the shell.
  return {
    name: typeof name === "string" ? name : "",
    currency: CURRENCY_IDS.find((id) => id === currency) ?? deviceCurrency(),
    livingSky: live !== false && live !== 0,
  };
}

function write(engine: Records, key: Document, patch: Record<string, unknown>): Mutation | null {
  const row = rowOf(engine, key);
  const before = read(row);
  const data = canonical({ ...before, ...patch });
  if (row && canonical(before) === data) return null;
  return row ? updateRecord(row.id, data) : createRecord("doc", key, data);
}

export const setLifeName = (engine: Records, name: string): Mutation | null => write(engine, "profile", { name: name.trim().slice(0, 60) });
export const setCurrency = (engine: Records, currency: CurrencyId): Mutation | null => write(engine, "settings", { currency });
/** With the currency shown until now: a document without one means dollars to the pages (`domain/repair.ts`). */
export const setLivingSky = (engine: Records, live: boolean): Mutation | null => write(engine, "settings", { currency: lifePreferences(engine).currency, live });

/** The list that new notes go to (ADR 0102), also when it is in the trash or gone by now. Of two made offline the later one counts. */
export function notesList(engine: Records): string | undefined {
  const { list } = read(rowOf(engine, "notes"));
  return typeof list === "string" && list !== "" ? list : undefined;
}
export const setNotesList = (engine: Records, list: string): Mutation | null => write(engine, "notes", { list });
