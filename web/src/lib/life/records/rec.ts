/** A record as the pages read it: `k` is its collection, `id` its key there. */
export interface Rec {
  k: string;
  id: string;
  /** When the server took it, ms; larger than every real time while it has not; 0 for what a blank planner starts with. */
  u: number;
  /** What it says; without it the record is a deletion. */
  d?: Record<string, unknown>;
  x?: true;
}
