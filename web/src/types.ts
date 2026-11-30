export type DiaperKind = "pee" | "poop";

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
  note?: string;
};

export type LogEntry = FeedEntry | DiaperEntry;

export type CareLog = {
  version: 1;
  homecoming: string;
  updatedAt: string;
  entries: LogEntry[];
};
