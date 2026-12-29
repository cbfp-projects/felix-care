export type DiaperKind = "pee" | "poop";
export type DiaperSize = "small" | "big";

export type FeedEntry = {
  id: string;
  type: "feed";
  /** Bottle start time (ISO with offset) */
  at: string;
  ml: number;
  note?: string;
};

export type DiaperEntry = {
  id: string;
  type: "diaper";
  at: string;
  kind: DiaperKind;
  /** Defaults to small when missing (older entries) */
  size?: DiaperSize;
  note?: string;
};

export type VitaminDEntry = {
  id: string;
  type: "vitamin_d";
  at: string;
  note?: string;
};

export type LogEntry = FeedEntry | DiaperEntry | VitaminDEntry;

/** Daily feed target that applies from `from` (YYYY-MM-DD) until the next step. */
export type FeedTargetStep = {
  from: string;
  ml: number;
};

export type CareLog = {
  version: 1;
  homecoming: string;
  updatedAt: string;
  entries: LogEntry[];
  /** Oldest → newest. Missing logs use the built-in history. */
  feedTargets?: FeedTargetStep[];
};
