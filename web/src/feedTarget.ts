import type { FeedTargetStep } from "./types";

/** 660 ml/day until the Dec 22 visit; 700 ml/day from that day. */
export const DEFAULT_FEED_TARGETS: FeedTargetStep[] = [
  { from: "2026-11-27", ml: 660 },
  { from: "2026-12-22", ml: 700 },
];

const DAY_MINUTES = 24 * 60;

export function normalizeFeedTargets(
  steps: FeedTargetStep[] | undefined,
): FeedTargetStep[] {
  const source = steps && steps.length > 0 ? steps : DEFAULT_FEED_TARGETS;
  const byDay = new Map<string, number>();
  for (const step of source) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(step.from)) continue;
    if (!Number.isFinite(step.ml) || step.ml <= 0) continue;
    byDay.set(step.from, Math.round(step.ml));
  }
  const cleaned = [...byDay.entries()]
    .map(([from, ml]) => ({ from, ml }))
    .sort((a, b) => a.from.localeCompare(b.from));
  return cleaned.length > 0 ? cleaned : [...DEFAULT_FEED_TARGETS];
}

export function targetForDay(steps: FeedTargetStep[], day: string): number {
  const history = normalizeFeedTargets(steps);
  let ml = history[0]!.ml;
  for (const step of history) {
    if (step.from <= day) ml = step.ml;
    else break;
  }
  return ml;
}

/** Even pace across the calendar day. Past days use the full target. */
export function paceMl(
  target: number,
  day: string,
  today: string,
  now: Date,
): number {
  if (day < today) return target;
  if (day > today) return 0;
  const minutes =
    now.getHours() * 60 + now.getMinutes() + now.getSeconds() / 60;
  return Math.round((target * minutes) / DAY_MINUTES);
}

export function upsertFeedTarget(
  steps: FeedTargetStep[],
  from: string,
  ml: number,
): FeedTargetStep[] {
  return normalizeFeedTargets([
    ...normalizeFeedTargets(steps).filter((step) => step.from !== from),
    { from, ml: Math.round(ml) },
  ]);
}
