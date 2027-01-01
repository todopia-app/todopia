import type { LifeRecord } from "../core/pb/todopia/sync/v1/entities_pb";

/** Of several rows of one name the one the server took last; one it has not taken yet is later still (ADR 0096 §3). */
export function latest(rows: Iterable<LifeRecord>): LifeRecord | undefined {
  let best: LifeRecord | undefined;
  for (const row of rows) if (!best || isLater(row, best)) best = row;
  return best;
}

const takenAt = (row: LifeRecord): number => (row.updatedAt ? Number(row.updatedAt.seconds) * 1000 + row.updatedAt.nanos / 1e6 : Infinity);

function isLater(a: LifeRecord, b: LifeRecord): boolean {
  const [one, other] = [takenAt(a), takenAt(b)];
  return one === other ? a.id > b.id : one > other;
}
