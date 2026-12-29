import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { canSaveToGitHub, fetchLog, newId, saveLog } from "./api/log";
import {
  paceMl,
  targetForDay,
  upsertFeedTarget,
} from "./feedTarget";
import type { CareLog, DiaperKind, DiaperSize, LogEntry } from "./types";
import {
  dayAndTimeToDatetimeLocal,
  dayKey,
  formatClock,
  formatDayHeading,
  fromDatetimeLocalValue,
  isoToDatetimeLocal,
  parseDayKey,
  shiftDayKey,
  timePartFromDatetimeLocal,
  toTimeValue,
  withTimePart,
} from "./time";
import "./App.css";

type Sheet = "diaper" | "feed" | "vitamin_d" | "target" | null;

const VOLUME_MIN = 0;
const VOLUME_MAX = 150;
const VOLUME_TICKS = [30, 60, 90, 120] as const;
const PASSWORD_KEY = "felix-care-household-secret";
const TREND_RANGE_WEEK = 7;
const TREND_RANGE_MONTH = 30;
type TrendRange = "week" | "month" | "all";

type TrendDay = {
  key: string;
  label: string;
  shortLabel: string;
  ml: number;
  targetMl: number;
  feeds: number;
  diapers: number;
  /** Chronological (oldest → newest); stack draws bottom → top */
  feedMls: number[];
  diaperKinds: DiaperKind[];
};

function dayBreakdown(entries: LogEntry[], key: string): TrendDay {
  const day = entries
    .filter((e) => dayKey(e.at) === key)
    .sort((a, b) => a.at.localeCompare(b.at));
  const feedMls: number[] = [];
  const diaperKinds: DiaperKind[] = [];
  let ml = 0;
  for (const e of day) {
    if (e.type === "feed") {
      feedMls.push(e.ml);
      ml += e.ml;
    } else if (e.type === "diaper") {
      diaperKinds.push(e.kind);
    }
  }
  return {
    key,
    label: "",
    shortLabel: "",
    ml,
    targetMl: 0,
    feeds: feedMls.length,
    diapers: diaperKinds.length,
    feedMls,
    diaperKinds,
  };
}

const DAY_MINUTES = 24 * 60;
const HOUR_TICKS = [0, 6, 12, 18, 24];

function minutesOfDay(isoOrDate: string | Date): number {
  const d = typeof isoOrDate === "string" ? new Date(isoOrDate) : isoOrDate;
  return d.getHours() * 60 + d.getMinutes() + d.getSeconds() / 60;
}

function pctOfDay(minutes: number): number {
  return Math.min(100, Math.max(0, (minutes / DAY_MINUTES) * 100));
}

function formatHourTick(hour: number): string {
  if (hour === 0 || hour === 24) return "12a";
  if (hour === 12) return "12p";
  if (hour < 12) return `${hour}a`;
  return `${hour - 12}p`;
}

function BottleIcon({ size = 18 }: { size?: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden="true">
      <path
        fill="currentColor"
        d="M9 2h6v2l-1 1v2.2c1.7.6 3 2.3 3 4.3V20a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2v-8.5c0-2 1.3-3.7 3-4.3V5L9 4V2zm2 5.1c-1.1.4-2 1.5-2 2.9V20h6v-9.9c0-1.4-.9-2.5-2-2.9V7h-2v.1z"
      />
    </svg>
  );
}

function VitaminIcon({ size = 18 }: { size?: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden="true">
      <circle cx="12" cy="12" r="4" fill="currentColor" />
      {[0, 45, 90, 135, 180, 225, 270, 315].map((deg) => {
        const rad = (deg * Math.PI) / 180;
        const x1 = 12 + Math.cos(rad) * 6.2;
        const y1 = 12 + Math.sin(rad) * 6.2;
        const x2 = 12 + Math.cos(rad) * 9.4;
        const y2 = 12 + Math.sin(rad) * 9.4;
        return (
          <line
            key={deg}
            x1={x1}
            y1={y1}
            x2={x2}
            y2={y2}
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
          />
        );
      })}
    </svg>
  );
}

/** Minutes: events closer than this always merge into one bloom */
const CLUSTER_GAP_MIN = 30;
/** Petals shown in the fan before a +N overflow */
const MAX_FAN_PETALS = 4;
/** Extra air between bloom footprints on the full-width track */
const BLOOM_GAP_PX = 6;
/** Vertical step when stacking colliding blooms (px) */
const LANE_LIFT_PX = 34;
const MAX_LANES = 3;

type BloomCluster = {
  id: string;
  entries: LogEntry[];
  /** Stem at median clock time of the cluster */
  stemPct: number;
  stemMinutes: number;
  /** 0 = nearest the axis; higher = stacked farther out */
  lane: number;
  /** Which side of the axis this bloom occupies */
  side: "above" | "below";
};

function diaperSizeOf(e: Extract<LogEntry, { type: "diaper" }>): DiaperSize {
  return e.size === "big" ? "big" : "small";
}

function entryLabel(e: LogEntry): string {
  if (e.type === "feed") return `${e.ml} ml`;
  if (e.type === "vitamin_d") return "Vitamin D";
  const kind = e.kind === "pee" ? "Pee" : "Poop";
  return `${kind} · ${diaperSizeOf(e) === "big" ? "Big" : "Small"}`;
}

/**
 * Bottle icon diameter from volume.
 * Power law so radius(10 ml) = ½ radius(100 ml):
 *   α = log(0.5) / log(0.1) ≈ 0.301, diameter ∝ ml^α, pinned at 100 ml → 34px.
 */
const FEED_ICON_EXP = Math.log(0.5) / Math.log(0.1);
const FEED_ICON_AT_100 = 34;

function feedIconPx(ml: number): number {
  const v = Math.min(VOLUME_MAX, Math.max(0, ml));
  if (v <= 0) return Math.round(FEED_ICON_AT_100 * Math.pow(1 / 100, FEED_ICON_EXP));
  return Math.round(FEED_ICON_AT_100 * Math.pow(v / 100, FEED_ICON_EXP));
}

function diaperIconPx(size: DiaperSize): number {
  return size === "big" ? 36 : 24;
}

function diaperGlyphPx(size: DiaperSize): number {
  return size === "big" ? 18 : 12;
}

function entryTone(e: LogEntry): "feed" | "pee" | "poop" | "vitamin" {
  if (e.type === "feed") return "feed";
  if (e.type === "vitamin_d") return "vitamin";
  return e.kind;
}

function clusterTone(
  entries: LogEntry[],
): "feed" | "pee" | "poop" | "vitamin" | "mixed" {
  const tones = new Set(entries.map(entryTone));
  if (tones.size !== 1) return "mixed";
  return [...tones][0]!;
}

function medianMinutes(entries: LogEntry[]): number {
  const mins = entries.map((e) => minutesOfDay(e.at)).sort((a, b) => a - b);
  const mid = Math.floor(mins.length / 2);
  if (mins.length % 2 === 1) return mins[mid]!;
  return (mins[mid - 1]! + mins[mid]!) / 2;
}

/** Compact clock for bloom chips: 2:40p */
function formatBloomClockFromMinutes(minutes: number): string {
  const total = Math.round(minutes) % DAY_MINUTES;
  let h = Math.floor(total / 60);
  const m = total % 60;
  const ap = h >= 12 ? "p" : "a";
  h = h % 12;
  if (h === 0) h = 12;
  return `${h}:${String(m).padStart(2, "0")}${ap}`;
}

/** Max fan angles (deg from vertical-up) before time-span tightening */
function fanAngles(count: number): number[] {
  if (count <= 0) return [];
  if (count === 1) return [0];
  if (count === 2) return [-22, 22];
  if (count === 3) return [-30, 0, 30];
  return [-40, -12, 12, 40].slice(0, count);
}

function clusterTimeSpanMin(entries: LogEntry[]): number {
  if (entries.length <= 1) return 0;
  const mins = entries.map((e) => minutesOfDay(e.at));
  return Math.max(...mins) - Math.min(...mins);
}

/** 0.22 = almost stacked on the stem; 1 = full fan (events ~40+ min apart) */
function fanOpenness(spanMin: number): number {
  return 0.22 + 0.78 * Math.min(1, spanMin / 40);
}

function clusterFanLayout(
  entries: LogEntry[],
  visibleCount: number,
  solo: boolean,
  lane: number,
): { angles: number[]; radius: number; stemH: number } {
  const lift = lane * LANE_LIFT_PX;
  if (solo || visibleCount <= 1) {
    return { angles: [0], radius: 28 + lift, stemH: 22 + lift };
  }
  const open = fanOpenness(clusterTimeSpanMin(entries));
  const angles = fanAngles(visibleCount).map((a) => a * open);
  const baseR = 24 + Math.min(visibleCount, 4) * 2;
  const radius = Math.round(baseR * (0.55 + 0.45 * open) + lift);
  const stemH = Math.round(16 + 10 * open + lift);
  return { angles, radius, stemH };
}

/** Approximate horizontal half-width of a bloom’s petals (px). */
function bloomFootprintHalfPx(entries: LogEntry[]): number {
  const visible = Math.min(entries.length, MAX_FAN_PETALS);
  const solo = visible <= 1;
  const { angles, radius } = clusterFanLayout(entries, visible, solo, 0);
  const iconHalf = 19;
  if (solo) return iconHalf;
  const maxAngle = angles.reduce((m, a) => Math.max(m, Math.abs(a)), 0);
  return Math.sin((maxAngle * Math.PI) / 180) * radius + iconHalf;
}

function makeBloom(
  entries: LogEntry[],
  id: string,
  side: "above" | "below",
): BloomCluster {
  const stemMinutes = medianMinutes(entries);
  return {
    id,
    entries,
    stemMinutes,
    stemPct: pctOfDay(stemMinutes),
    lane: 0,
    side,
  };
}

function groupByTime(sorted: LogEntry[]): LogEntry[][] {
  const groups: LogEntry[][] = [];
  for (const e of sorted) {
    const last = groups[groups.length - 1];
    if (!last) {
      groups.push([e]);
      continue;
    }
    const prev = last[last.length - 1]!;
    if (minutesOfDay(e.at) - minutesOfDay(prev.at) <= CLUSTER_GAP_MIN) {
      last.push(e);
    } else {
      groups.push([e]);
    }
  }
  return groups;
}

/** Assign vertical lanes within one side when footprints collide. */
function assignLanes(
  blooms: BloomCluster[],
  trackWidthPx: number,
): BloomCluster[] {
  const width = Math.max(0, trackWidthPx);
  if (width < 80) return blooms;
  const placed: BloomCluster[] = [];
  for (const b of blooms) {
    let lane = 0;
    const half = bloomFootprintHalfPx(b.entries);
    while (lane < MAX_LANES) {
      const conflict = placed.some((p) => {
        if (p.lane !== lane) return false;
        const gapPx =
          (Math.abs(b.stemMinutes - p.stemMinutes) / DAY_MINUTES) * width;
        const need = bloomFootprintHalfPx(p.entries) + half + BLOOM_GAP_PX;
        return gapPx < need;
      });
      if (!conflict) break;
      lane += 1;
    }
    placed.push({ ...b, lane });
  }
  return placed;
}

/**
 * Two rows: feeds + vitamin D above the axis, diapers below.
 * Cluster and lane each row independently so cross-type pairs don’t fight.
 */
function buildBlooms(sorted: LogEntry[], trackWidthPx: number): BloomCluster[] {
  if (sorted.length === 0) return [];

  const above = sorted.filter(
    (e) => e.type === "feed" || e.type === "vitamin_d",
  );
  const diapers = sorted.filter((e) => e.type === "diaper");

  const aboveBlooms = assignLanes(
    groupByTime(above).map((entries, i) =>
      makeBloom(entries, `above-${i}-${entries[0]!.id}`, "above"),
    ),
    trackWidthPx,
  );
  const diaperBlooms = assignLanes(
    groupByTime(diapers).map((entries, i) =>
      makeBloom(entries, `diaper-${i}-${entries[0]!.id}`, "below"),
    ),
    trackWidthPx,
  );

  return [...aboveBlooms, ...diaperBlooms].sort(
    (a, b) => a.stemMinutes - b.stemMinutes,
  );
}

function petalClass(e: LogEntry): string {
  if (e.type === "feed") return "feed";
  if (e.type === "vitamin_d") return "vitamin";
  return `diaper ${e.kind}`;
}

function MarkIcon({ entry }: { entry: LogEntry }) {
  if (entry.type === "feed") {
    const icon = feedIconPx(entry.ml);
    const bottle = Math.max(12, Math.round(icon * 0.55));
    return (
      <span
        className="timeline-icon"
        style={{ "--icon-size": `${icon}px` } as CSSProperties}
        aria-hidden="true"
      >
        <BottleIcon size={bottle} />
      </span>
    );
  }
  if (entry.type === "vitamin_d") {
    return (
      <span
        className="timeline-icon"
        style={{ "--icon-size": "28px" } as CSSProperties}
        aria-hidden="true"
      >
        <VitaminIcon size={16} />
      </span>
    );
  }
  const size = diaperSizeOf(entry);
  const icon = diaperIconPx(size);
  const glyph = diaperGlyphPx(size);
  return (
    <span
      className="timeline-icon"
      style={
        {
          "--icon-size": `${icon}px`,
          "--glyph-size": `${glyph}px`,
        } as CSSProperties
      }
      aria-hidden="true"
    >
      <span className={`glyph diaper ${entry.kind} size-${size}`} />
    </span>
  );
}

function DayTimeline({
  entries,
  isToday,
  onSelect,
}: {
  entries: LogEntry[];
  isToday: boolean;
  onSelect: (entry: LogEntry) => void;
}) {
  const trackRef = useRef<HTMLDivElement>(null);
  const [trackWidth, setTrackWidth] = useState(360);
  const [openBloomId, setOpenBloomId] = useState<string | null>(null);

  const chronological = useMemo(
    () => [...entries].sort((a, b) => a.at.localeCompare(b.at)),
    [entries],
  );
  const blooms = useMemo(
    () => buildBlooms(chronological, trackWidth),
    [chronological, trackWidth],
  );
  const newestId =
    chronological.length > 0
      ? chronological[chronological.length - 1]!.id
      : null;
  const nowPct = isToday ? pctOfDay(minutesOfDay(new Date())) : null;
  const openBloom = blooms.find((b) => b.id === openBloomId) ?? null;

  useEffect(() => {
    setOpenBloomId(null);
  }, [chronological, trackWidth]);

  useEffect(() => {
    const node = trackRef.current;
    if (!node || typeof ResizeObserver === "undefined") return;
    const apply = () => setTrackWidth(Math.max(1, node.clientWidth));
    apply();
    const ro = new ResizeObserver(apply);
    ro.observe(node);
    return () => ro.disconnect();
  }, []);

  function pickFromBloom(entry: LogEntry) {
    setOpenBloomId(null);
    onSelect(entry);
  }

  return (
    <>
      <div className="timeline-scroll">
        <div
          className="timeline"
          ref={trackRef}
          role="list"
          aria-label="Day timeline"
        >
          <div className="timeline-axis" aria-hidden="true" />
          {HOUR_TICKS.map((h) => (
            <div
              key={h}
              className="timeline-tick"
              style={{ left: `${pctOfDay(h * 60)}%` }}
              aria-hidden="true"
            >
              <span className="timeline-tick-line" />
              <span className="timeline-tick-label">{formatHourTick(h)}</span>
            </div>
          ))}
          {nowPct != null && (
            <div
              className="timeline-now"
              style={{ left: `${nowPct}%` }}
              aria-hidden="true"
              title="Now"
            />
          )}
          {blooms.map((bloom) => {
            const { entries: group, stemPct, id, lane, side } = bloom;
            const solo = group.length === 1;
            const tone = clusterTone(group);
            const visible = group.slice(0, MAX_FAN_PETALS);
            const overflow = group.length - visible.length;
            const { angles, radius, stemH } = clusterFanLayout(
              group,
              visible.length,
              solo,
              lane,
            );
            const hasNewest = group.some((e) => e.id === newestId);

            return (
              <div
                key={id}
                className={`timeline-bloom tone-${tone} side-${side} lane-${lane} ${
                  hasNewest ? "has-newest" : ""
                } ${solo ? "solo" : "cluster"}`}
                style={
                  {
                    left: `${stemPct}%`,
                    "--stem-h": `${stemH}px`,
                    zIndex: 2 + lane,
                  } as CSSProperties
                }
                role="listitem"
              >
                <span className="bloom-stem" aria-hidden="true" />
                <span className="bloom-pearl" aria-hidden="true" />
                {visible.map((e, i) => {
                  const raw = angles[i] ?? 0;
                  const angle = side === "below" ? 180 + raw : raw;
                  const isNewest = e.id === newestId;
                  return (
                    <button
                      key={e.id}
                      type="button"
                      className={`bloom-petal ${petalClass(e)} ${
                        isNewest ? "newest" : ""
                      }`}
                      style={
                        {
                          "--angle": `${angle}deg`,
                          "--r": `${radius}px`,
                        } as CSSProperties
                      }
                      title={`${entryLabel(e)} · ${formatClock(e.at)}`}
                      onClick={() => {
                        if (solo) onSelect(e);
                        else setOpenBloomId(id);
                      }}
                    >
                      <MarkIcon entry={e} />
                    </button>
                  );
                })}
                {overflow > 0 && (
                  <button
                    type="button"
                    className="bloom-petal bloom-more"
                    style={
                      {
                        "--angle": `${side === "below" ? 180 : 0}deg`,
                        "--r": `${radius + 18}px`,
                      } as CSSProperties
                    }
                    title={`${overflow} more — tap to open`}
                    onClick={() => setOpenBloomId(id)}
                  >
                    <span className="timeline-icon more-chip">+{overflow}</span>
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {openBloom && (
        <div
          className="overlay bloom-overlay"
          role="dialog"
          aria-modal="true"
          aria-label="Cluster events"
          onClick={() => setOpenBloomId(null)}
        >
          <div
            className="sheet bloom-sheet"
            onClick={(ev) => ev.stopPropagation()}
          >
            <h2>Around {formatBloomClockFromMinutes(openBloom.stemMinutes)}</h2>
            <ul className="bloom-list">
              {openBloom.entries.map((e) => (
                <li key={e.id}>
                  <button
                    type="button"
                    className={`bloom-list-item ${petalClass(e)}`}
                    onClick={() => pickFromBloom(e)}
                  >
                    <span
                      className="bloom-list-icon"
                      style={
                        e.type === "feed"
                          ? ({
                              "--icon-size": `${feedIconPx(e.ml)}px`,
                            } as CSSProperties)
                          : e.type === "vitamin_d"
                            ? ({ "--icon-size": "28px" } as CSSProperties)
                            : ({
                                "--icon-size": `${diaperIconPx(diaperSizeOf(e))}px`,
                                "--glyph-size": `${diaperGlyphPx(diaperSizeOf(e))}px`,
                              } as CSSProperties)
                      }
                      aria-hidden="true"
                    >
                      {e.type === "feed" ? (
                        <BottleIcon
                          size={Math.max(12, Math.round(feedIconPx(e.ml) * 0.55))}
                        />
                      ) : e.type === "vitamin_d" ? (
                        <VitaminIcon size={16} />
                      ) : (
                        <span
                          className={`glyph diaper ${e.kind} size-${diaperSizeOf(e)}`}
                        />
                      )}
                    </span>
                    <span className="bloom-list-main">
                      <strong>{entryLabel(e)}</strong>
                      <span className="sub">{formatClock(e.at)}</span>
                    </span>
                    <span className="bloom-list-chevron" aria-hidden="true">
                      ›
                    </span>
                  </button>
                </li>
              ))}
            </ul>
            <div className="sheet-actions">
              <button
                type="button"
                className="cancel"
                onClick={() => setOpenBloomId(null)}
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

function FeedPace({
  totalMl,
  targetMl,
  pace,
  isToday,
  onEditTarget,
}: {
  totalMl: number;
  targetMl: number;
  pace: number;
  isToday: boolean;
  onEditTarget: () => void;
}) {
  const scale = Math.max(targetMl, totalMl, 1);
  const fillPct = Math.min(100, (totalMl / scale) * 100);
  const pacePct = Math.min(100, (pace / scale) * 100);
  const delta = totalMl - pace;
  const paceLabel = isToday
    ? delta === 0
      ? "on pace"
      : delta > 0
        ? `${delta} ml ahead of pace`
        : `${-delta} ml behind pace`
    : totalMl >= targetMl
      ? "reached target"
      : `${targetMl - totalMl} ml under target`;

  return (
    <div className="feed-pace">
      <div className="feed-pace-head">
        <span className="feed-pace-total">
          {totalMl}
          <span className="feed-pace-unit"> / {targetMl} ml</span>
        </span>
        <button type="button" className="target-edit" onClick={onEditTarget}>
          Target {targetMl}
        </button>
      </div>
      <div
        className="feed-pace-track"
        role="meter"
        aria-valuemin={0}
        aria-valuemax={targetMl}
        aria-valuenow={totalMl}
        aria-label={`${totalMl} of ${targetMl} milliliters, pace ${pace}`}
      >
        <span className="feed-pace-fill" style={{ width: `${fillPct}%` }} />
        <span
          className="feed-pace-mark"
          style={{ left: `${pacePct}%` }}
          title={isToday ? `Pace ${pace} ml` : `Target ${targetMl} ml`}
        />
      </div>
      <div className="feed-pace-foot">
        <span>{isToday ? `Pace ${pace} ml` : `Target ${targetMl} ml`}</span>
        <span>{paceLabel}</span>
      </div>
    </div>
  );
}

/** Milk chamber: neck under the collar, then the bottle body. */
const BOTTLE_PATH =
  "M15 28h10v4.2c0 1.6 1.2 2.6 3.2 3.8 2.4 1.4 3.8 3.6 3.8 6.6V86c0 4.2-3.2 7.2-7.4 7.2H15.4C11.2 93.2 8 90.2 8 86V42.6c0-3 1.4-5.2 3.8-6.6 2-1.2 3.2-2.2 3.2-3.8V28z";
const NIPPLE_PATH =
  "M20 1.4c-4.2 0-6.6 2.8-6.6 6.2 0 2.8 1.8 4.6 3.2 6 .8.8 1.1 1.6 1.1 2.6h4.6c0-1 .3-1.8 1.1-2.6 1.4-1.4 3.2-3.2 3.2-6 0-3.4-2.4-6.2-6.6-6.2z";
const COLLAR_PATH =
  "M11.4 16.4h17.2c1.3 0 2.3 1 2.3 2.3v5.4c0 1.3-1 2.3-2.3 2.3H11.4c-1.3 0-2.3-1-2.3-2.3v-5.4c0-1.3 1-2.3 2.3-2.3z";
const BOTTLE_BODY_TOP = 40;
const BOTTLE_BODY_BOTTOM = 90;
const BOTTLE_NECK_TOP = 29;
const FEED_TONES = [
  "var(--accent)",
  "var(--diaper)",
  "var(--bottle)",
  "var(--vitamin)",
  "#6b4c7a",
  "#3d6b6b",
  "var(--danger)",
  "var(--muted)",
] as const;

function milkSurfaceY(ml: number, targetMl: number): number {
  const target = Math.max(targetMl, 1);
  const bodyH = BOTTLE_BODY_BOTTOM - BOTTLE_BODY_TOP;
  if (ml <= target) {
    const ratio = Math.max(0, ml / target);
    return BOTTLE_BODY_BOTTOM - ratio * bodyH;
  }
  const overflow = Math.min(1, (ml - target) / (target * 0.18));
  return BOTTLE_BODY_TOP - overflow * (BOTTLE_BODY_TOP - BOTTLE_NECK_TOP);
}

function FeedBottle({
  ml,
  targetMl,
  feedMls,
  dense,
}: {
  ml: number;
  targetMl: number;
  feedMls: number[];
  dense: boolean;
}) {
  const clipId = useId().replace(/:/g, "");
  const surface = milkSurfaceY(ml, targetMl);
  const fillH = Math.max(0, BOTTLE_BODY_BOTTOM - surface);
  const sum = ml || 1;
  let cursor = BOTTLE_BODY_BOTTOM;

  return (
    <svg
      className="feed-bottle"
      viewBox="0 0 40 96"
      preserveAspectRatio={dense ? "none" : "xMidYMax meet"}
      aria-hidden="true"
    >
      <defs>
        <clipPath id={clipId}>
          <path d={BOTTLE_PATH} />
        </clipPath>
      </defs>
      <path className="feed-bottle-glass" d={BOTTLE_PATH} />
      <g clipPath={`url(#${clipId})`}>
        {ml > 0 &&
          (dense || feedMls.length === 0 ? (
            <rect
              className="feed-bottle-milk"
              x="0"
              y={surface}
              width="40"
              height={fillH}
            />
          ) : (
            feedMls.map((feedMl, i) => {
              const h = (feedMl / sum) * fillH;
              cursor -= h;
              return (
                <rect
                  key={i}
                  x="0"
                  y={cursor}
                  width="40"
                  height={Math.max(h, 0.4)}
                  fill={FEED_TONES[i % FEED_TONES.length]}
                  opacity="0.88"
                />
              );
            })
          ))}
        {!dense && (
          <g className="feed-bottle-ticks">
            <line x1="10.5" x2="14" y1="52" y2="52" />
            <line x1="10.5" x2="14" y1="64" y2="64" />
            <line x1="10.5" x2="14" y1="76" y2="76" />
          </g>
        )}
        <line
          className="feed-bottle-full"
          x1="10"
          x2="30"
          y1={BOTTLE_BODY_TOP}
          y2={BOTTLE_BODY_TOP}
        />
      </g>
      <path className="feed-bottle-outline" d={BOTTLE_PATH} />
      <path className="feed-bottle-collar" d={COLLAR_PATH} />
      <path className="feed-bottle-nipple" d={NIPPLE_PATH} />
    </svg>
  );
}

function TrendSparks({
  series,
  selectedKey,
  range,
  onRangeChange,
  onSelect,
}: {
  series: TrendDay[];
  selectedKey: string;
  range: TrendRange;
  onRangeChange: (range: TrendRange) => void;
  onSelect: (key: string) => void;
}) {
  const DIAPER_GUIDE = 6;
  const plotH = 48;
  const bottleH = range === "week" ? 96 : 78;
  const maxDiapers = Math.max(DIAPER_GUIDE, ...series.map((s) => s.diapers), 1);
  const dense = range !== "week";
  const cols = `repeat(${series.length}, minmax(0, 1fr))`;

  function guideBottom(value: number, max: number): string {
    return `${(value / max) * 100}%`;
  }

  return (
    <div className={`trends ${dense ? "trends-month" : "trends-week"}`}>
      <div className="trend-row trend-row-bottles" aria-label="Daily feed volume">
        <span className="trend-label">ml</span>
        <div className="trend-plot trend-plot-bottles" style={{ height: bottleH }}>
          <div className="trend-bars" style={{ gridTemplateColumns: cols }}>
            {series.map((s, i) => {
              const selected = s.key === selectedKey;
              const edge =
                i <= 1 ? "edge-start" : i >= series.length - 2 ? "edge-end" : "";
              return (
                <button
                  key={s.key}
                  type="button"
                  className={`trend-col trend-col-bottle ${selected ? "active" : ""}`}
                  title={`${s.label}: ${s.ml} ml · target ${s.targetMl} ml · ${s.feeds} feeds`}
                  aria-label={`${s.label}: ${s.ml} milliliters, target ${s.targetMl}, ${s.feeds} feeds`}
                  onClick={() => onSelect(s.key)}
                >
                  {selected && (
                    <span
                      className={`trend-value bottle-value ${edge}`.trim()}
                      aria-hidden="true"
                    >
                      {s.ml}
                    </span>
                  )}
                  <FeedBottle
                    ml={s.ml}
                    targetMl={s.targetMl}
                    feedMls={s.feedMls}
                    dense={dense}
                  />
                </button>
              );
            })}
          </div>
        </div>
        <div className="trend-axis" style={{ height: bottleH }} aria-hidden="true" />
      </div>

      <div className="trend-row" aria-label="Daily diapers">
        <span className="trend-label">diapers</span>
        <div className="trend-plot" style={{ height: plotH }}>
          <span
            className="trend-guide major"
            style={{ bottom: guideBottom(DIAPER_GUIDE, maxDiapers) }}
            aria-hidden="true"
          />
          <div className="trend-bars" style={{ gridTemplateColumns: cols }}>
            {series.map((s) => {
              const selected = s.key === selectedKey;
              const h = Math.max(
                s.diapers > 0 ? 4 : 2,
                Math.round((s.diapers / maxDiapers) * plotH),
              );
              return (
                <button
                  key={s.key}
                  type="button"
                  className={`trend-col ${selected ? "active" : ""}`}
                  title={`${s.label}: ${s.diapers} diapers`}
                  aria-label={`${s.label}: ${s.diapers} diapers`}
                  onClick={() => onSelect(s.key)}
                >
                  <span className="trend-stack" style={{ height: h }}>
                    {s.diaperKinds.map((kind, i) => (
                      <span
                        key={`${s.key}-d${i}`}
                        className={`trend-seg diaper-${kind}`}
                        style={{ flex: "1 1 0" }}
                        title={kind}
                      />
                    ))}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
        <div className="trend-axis" style={{ height: plotH }} aria-hidden="true">
          <span
            className="trend-axis-tick"
            style={{ bottom: guideBottom(DIAPER_GUIDE, maxDiapers) }}
          >
            {DIAPER_GUIDE}
          </span>
        </div>
      </div>

      <div className="trend-day-labels" aria-hidden="true">
        <span className="trend-label" />
        <div
          className="trend-bars trend-label-row"
          style={{ gridTemplateColumns: `repeat(${series.length}, minmax(0, 1fr))` }}
        >
          {series.map((s, i) => {
            const selected = s.key === selectedKey;
            // Month packs ~30 columns — show ends + every 5th day + selection
            // so adjacent day numbers don't collide under the bars.
            const dayNum = Number(s.shortLabel);
            const monthStart = s.shortLabel.length > 2;
            const showDense =
              selected ||
              i === 0 ||
              i === series.length - 1 ||
              monthStart ||
              dayNum === 1 ||
              dayNum % 5 === 0;
            const show = !dense || showDense;
            return (
              <span
                key={s.key}
                className={`trend-day-label ${selected ? "active" : ""} ${show ? "" : "is-blank"}`.trim()}
                title={s.label}
              >
                {show ? (dense ? s.shortLabel : s.label) : ""}
              </span>
            );
          })}
        </div>
        <span className="trend-axis-spacer" />
      </div>

      <div className="trend-range" role="tablist" aria-label="Trend range">
        <button
          type="button"
          role="tab"
          aria-pressed={range === "week"}
          className={range === "week" ? "active" : ""}
          onClick={() => onRangeChange("week")}
        >
          Last week
        </button>
        <button
          type="button"
          role="tab"
          aria-pressed={range === "month"}
          className={range === "month" ? "active" : ""}
          onClick={() => onRangeChange("month")}
        >
          Last month
        </button>
        <button
          type="button"
          role="tab"
          aria-pressed={range === "all"}
          className={range === "all" ? "active" : ""}
          onClick={() => onRangeChange("all")}
        >
          All time
        </button>
      </div>
    </div>
  );
}

export default function App() {
  const [log, setLog] = useState<CareLog | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [sheet, setSheet] = useState<Sheet>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [viewDay, setViewDay] = useState(() => dayKey(new Date()));
  const [trendRange, setTrendRange] = useState<TrendRange>("week");
  const [now, setNow] = useState(() => new Date());
  const [targetMl, setTargetMl] = useState(700);
  const [targetFrom, setTargetFrom] = useState(() => dayKey(new Date()));

  const [diaperKind, setDiaperKind] = useState<DiaperKind>("pee");
  const [diaperSize, setDiaperSize] = useState<DiaperSize>("small");
  const [diaperAt, setDiaperAt] = useState(() =>
    dayAndTimeToDatetimeLocal(dayKey(new Date()), toTimeValue(new Date())),
  );
  const [feedMl, setFeedMl] = useState(90);
  const [feedAt, setFeedAt] = useState(() =>
    dayAndTimeToDatetimeLocal(
      dayKey(new Date()),
      toTimeValue(new Date(Date.now() - 30 * 60 * 1000)),
    ),
  );
  const [vitaminAt, setVitaminAt] = useState(() =>
    dayAndTimeToDatetimeLocal(dayKey(new Date()), toTimeValue(new Date())),
  );
  const [password, setPassword] = useState(
    () => localStorage.getItem(PASSWORD_KEY) ?? "",
  );

  const githubSave = canSaveToGitHub();
  const today = dayKey(new Date());

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setLog(await fetchLog());
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 60_000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    function onVisible() {
      if (document.visibilityState === "visible" && !saving) {
        void load();
      }
    }
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [load, saving]);

  const dayEntries = useMemo(() => {
    if (!log) return [];
    return log.entries
      .filter((e) => dayKey(e.at) === viewDay)
      .sort((a, b) => b.at.localeCompare(a.at));
  }, [log, viewDay]);

  const trendSeries = useMemo(() => {
    const entries = log?.entries ?? [];
    const start =
      trendRange === "all"
        ? (log?.homecoming ?? today)
        : shiftDayKey(
            today,
            -(trendRange === "week" ? TREND_RANGE_WEEK : TREND_RANGE_MONTH) + 1,
          );
    const out: TrendDay[] = [];
    for (let key = start; key <= today; key = shiftDayKey(key, 1)) {
      const t = dayBreakdown(entries, key);
      const d = parseDayKey(key);
      const dayNum = String(d.getDate());
      out.push({
        ...t,
        targetMl: targetForDay(log?.feedTargets ?? [], key),
        label:
          trendRange === "week"
            ? d.toLocaleDateString(undefined, { weekday: "short" })
            : d.toLocaleDateString(undefined, { month: "short", day: "numeric" }),
        shortLabel:
          trendRange === "all" && d.getDate() === 1
            ? d.toLocaleDateString(undefined, { month: "short" })
            : dayNum,
      });
    }
    return out;
  }, [log, today, trendRange]);

  function closeSheet() {
    setSheet(null);
    setEditingId(null);
  }

  function openDiaper() {
    setEditingId(null);
    setDiaperKind("pee");
    setDiaperSize("small");
    setDiaperAt(
      dayAndTimeToDatetimeLocal(viewDay, toTimeValue(new Date())),
    );
    setSheet("diaper");
    setStatus(null);
  }

  function openFeed() {
    setEditingId(null);
    setFeedMl(90);
    setFeedAt(
      dayAndTimeToDatetimeLocal(
        viewDay,
        toTimeValue(new Date(Date.now() - 30 * 60 * 1000)),
      ),
    );
    setSheet("feed");
    setStatus(null);
  }

  function openTarget() {
    setEditingId(null);
    const current = targetForDay(log?.feedTargets ?? [], today);
    setTargetMl(current);
    setTargetFrom(today);
    setSheet("target");
    setStatus(null);
  }

  function openVitamin() {
    setEditingId(null);
    setVitaminAt(
      dayAndTimeToDatetimeLocal(viewDay, toTimeValue(new Date())),
    );
    setSheet("vitamin_d");
    setStatus(null);
  }

  function openEdit(entry: LogEntry) {
    setEditingId(entry.id);
    setStatus(null);
    if (entry.type === "feed") {
      setFeedMl(entry.ml);
      setFeedAt(isoToDatetimeLocal(entry.at));
      setSheet("feed");
    } else if (entry.type === "vitamin_d") {
      setVitaminAt(isoToDatetimeLocal(entry.at));
      setSheet("vitamin_d");
    } else {
      setDiaperKind(entry.kind);
      setDiaperSize(diaperSizeOf(entry));
      setDiaperAt(isoToDatetimeLocal(entry.at));
      setSheet("diaper");
    }
  }

  async function persist(next: CareLog, message: string) {
    setSaving(true);
    setError(null);
    setStatus(null);
    try {
      if (githubSave && password) {
        localStorage.setItem(PASSWORD_KEY, password);
      }
      const saved = await saveLog(next, password || null, message);
      setLog(saved);
      closeSheet();
      setStatus(githubSave ? "Saved" : "Saved on this device");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Save failed");
    } finally {
      setSaving(false);
    }
  }

  async function submitDiaper() {
    if (!log) return;
    const at = fromDatetimeLocalValue(diaperAt);
    const entry: LogEntry = {
      id: editingId ?? newId("d"),
      type: "diaper",
      at,
      kind: diaperKind,
      size: diaperSize,
    };
    const entries = editingId
      ? log.entries.map((e) => (e.id === editingId ? entry : e))
      : [...log.entries, entry];
    setViewDay(dayKey(at));
    await persist(
      { ...log, entries },
      editingId
        ? `care: edit diaper ${diaperKind} ${diaperSize}`
        : `care: diaper ${diaperKind} ${diaperSize}`,
    );
  }

  async function submitFeed() {
    if (!log) return;
    if (!Number.isFinite(feedMl) || feedMl <= 0) {
      setError("Enter a volume in ml");
      return;
    }
    const at = fromDatetimeLocalValue(feedAt);
    const entry: LogEntry = {
      id: editingId ?? newId("f"),
      type: "feed",
      at,
      ml: Math.round(feedMl),
    };
    const entries = editingId
      ? log.entries.map((e) => (e.id === editingId ? entry : e))
      : [...log.entries, entry];
    setViewDay(dayKey(at));
    await persist(
      { ...log, entries },
      editingId
        ? `care: edit feed ${Math.round(feedMl)}ml`
        : `care: feed ${Math.round(feedMl)}ml`,
    );
  }

  async function submitVitamin() {
    if (!log) return;
    const at = fromDatetimeLocalValue(vitaminAt);
    const entry: LogEntry = {
      id: editingId ?? newId("v"),
      type: "vitamin_d",
      at,
    };
    const entries = editingId
      ? log.entries.map((e) => (e.id === editingId ? entry : e))
      : [...log.entries, entry];
    setViewDay(dayKey(at));
    await persist(
      { ...log, entries },
      editingId ? "care: edit vitamin D" : "care: vitamin D",
    );
  }

  async function submitTarget() {
    if (!log) return;
    if (!Number.isFinite(targetMl) || targetMl < 100 || targetMl > 2000) {
      setError("Enter a daily target between 100 and 2000 ml");
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(targetFrom)) {
      setError("Choose the date this target starts");
      return;
    }
    await persist(
      {
        ...log,
        feedTargets: upsertFeedTarget(log.feedTargets ?? [], targetFrom, targetMl),
      },
      `care: feed target ${Math.round(targetMl)}ml from ${targetFrom}`,
    );
  }

  async function deleteEditing() {
    if (!log || !editingId) return;
    if (!window.confirm("Delete this entry?")) return;
    await persist(
      { ...log, entries: log.entries.filter((e) => e.id !== editingId) },
      "care: delete entry",
    );
  }

  const dayTitle = formatDayHeading(viewDay, today);
  const dayTarget = targetForDay(log?.feedTargets ?? [], viewDay);
  const dayFeedMl = dayEntries.reduce(
    (sum, entry) => (entry.type === "feed" ? sum + entry.ml : sum),
    0,
  );
  const dayPace = paceMl(dayTarget, viewDay, today, now);

  return (
    <div className="app">
      <header className="header">
        <h1>Félix Care</h1>
        <span className="sub">
          {githubSave ? "household sync" : "this device only"}
        </span>
      </header>

      <div className="actions">
        <button type="button" className="big diaper" onClick={openDiaper}>
          <strong>Diaper</strong>
        </button>
        <button type="button" className="big bottle" onClick={openFeed}>
          <strong>Biberon</strong>
        </button>
        <button type="button" className="big vitamin" onClick={openVitamin}>
          <strong>Vitamin D</strong>
        </button>
      </div>

      {error && <div className="banner error">{error}</div>}
      {status && <div className="banner ok">{status}</div>}

      <section className="panel">
        <TrendSparks
          series={trendSeries}
          selectedKey={viewDay}
          range={trendRange}
          onRangeChange={setTrendRange}
          onSelect={setViewDay}
        />
      </section>

      <section className="panel timeline-panel">
        <h2>{dayTitle}</h2>
        {loading && <div className="sub">Loading…</div>}
        {!loading && log && (
          <FeedPace
            totalMl={dayFeedMl}
            targetMl={dayTarget}
            pace={dayPace}
            isToday={viewDay === today}
            onEditTarget={openTarget}
          />
        )}
        {!loading && dayEntries.length === 0 && (
          <div className="sub timeline-empty">Nothing logged</div>
        )}
        {!loading && (
          <DayTimeline
            entries={dayEntries}
            isToday={viewDay === today}
            onSelect={openEdit}
          />
        )}
      </section>

      {sheet === "diaper" && (
        <div className="overlay" role="dialog" aria-modal="true">
          <div className="sheet">
            <h2>{editingId ? "Edit diaper" : "Diaper"}</h2>
            <div className="field">
              <label>Type</label>
              <div className="chips">
                <button
                  type="button"
                  className={`chip ${diaperKind === "pee" ? "active" : ""}`}
                  onClick={() => setDiaperKind("pee")}
                >
                  Pee
                </button>
                <button
                  type="button"
                  className={`chip ${diaperKind === "poop" ? "active" : ""}`}
                  onClick={() => setDiaperKind("poop")}
                >
                  Poop
                </button>
              </div>
            </div>
            <div className="field">
              <label>Size</label>
              <div className="chips">
                <button
                  type="button"
                  className={`chip ${diaperSize === "small" ? "active" : ""}`}
                  onClick={() => setDiaperSize("small")}
                >
                  Small
                </button>
                <button
                  type="button"
                  className={`chip ${diaperSize === "big" ? "active" : ""}`}
                  onClick={() => setDiaperSize("big")}
                >
                  Big
                </button>
              </div>
            </div>
            <div className="field">
              <label htmlFor="diaper-at">Time</label>
              <input
                id="diaper-at"
                type="time"
                value={timePartFromDatetimeLocal(diaperAt)}
                onChange={(ev) =>
                  setDiaperAt(withTimePart(diaperAt, ev.target.value))
                }
              />
            </div>
            {githubSave && (
              <div className="field">
                <label htmlFor="pw-d">Household password</label>
                <input
                  id="pw-d"
                  type="password"
                  autoComplete="current-password"
                  value={password}
                  onChange={(ev) => setPassword(ev.target.value)}
                />
              </div>
            )}
            <div className="sheet-actions">
              <button
                type="button"
                className="cancel"
                onClick={closeSheet}
                disabled={saving}
              >
                Cancel
              </button>
              <button
                type="button"
                className="submit"
                onClick={() => void submitDiaper()}
                disabled={saving}
              >
                {saving ? "Saving…" : "Save"}
              </button>
            </div>
            {editingId && (
              <button
                type="button"
                className="delete-link"
                onClick={() => void deleteEditing()}
                disabled={saving}
              >
                Delete
              </button>
            )}
          </div>
        </div>
      )}

      {sheet === "vitamin_d" && (
        <div className="overlay" role="dialog" aria-modal="true">
          <div className="sheet">
            <h2>{editingId ? "Edit vitamin D" : "Vitamin D"}</h2>
            <div className="field">
              <label htmlFor="vitamin-at">Time</label>
              <input
                id="vitamin-at"
                type="time"
                value={timePartFromDatetimeLocal(vitaminAt)}
                onChange={(ev) =>
                  setVitaminAt(withTimePart(vitaminAt, ev.target.value))
                }
              />
            </div>
            {githubSave && (
              <div className="field">
                <label htmlFor="pw-v">Household password</label>
                <input
                  id="pw-v"
                  type="password"
                  autoComplete="current-password"
                  value={password}
                  onChange={(ev) => setPassword(ev.target.value)}
                />
              </div>
            )}
            <div className="sheet-actions">
              <button
                type="button"
                className="cancel"
                onClick={closeSheet}
                disabled={saving}
              >
                Cancel
              </button>
              <button
                type="button"
                className="submit"
                onClick={() => void submitVitamin()}
                disabled={saving}
              >
                {saving ? "Saving…" : "Save"}
              </button>
            </div>
            {editingId && (
              <button
                type="button"
                className="delete-link"
                onClick={() => void deleteEditing()}
                disabled={saving}
              >
                Delete
              </button>
            )}
          </div>
        </div>
      )}

      {sheet === "target" && (
        <div className="overlay" role="dialog" aria-modal="true">
          <div className="sheet">
            <h2>Daily feed target</h2>
            <p className="sub target-help">
              Change this only when the pediatrician sets a new daily amount.
              Earlier days keep the target that applied then.
            </p>
            <div className="field">
              <label htmlFor="target-ml">Target (ml / day)</label>
              <input
                id="target-ml"
                type="number"
                min={100}
                max={2000}
                step={10}
                value={targetMl}
                onChange={(ev) => setTargetMl(Number(ev.target.value))}
              />
            </div>
            <div className="field">
              <label htmlFor="target-from">Starts on</label>
              <input
                id="target-from"
                type="date"
                value={targetFrom}
                onChange={(ev) => setTargetFrom(ev.target.value)}
              />
            </div>
            {githubSave && (
              <div className="field">
                <label htmlFor="pw-t">Household password</label>
                <input
                  id="pw-t"
                  type="password"
                  autoComplete="current-password"
                  value={password}
                  onChange={(ev) => setPassword(ev.target.value)}
                />
              </div>
            )}
            <div className="sheet-actions">
              <button
                type="button"
                className="cancel"
                onClick={closeSheet}
                disabled={saving}
              >
                Cancel
              </button>
              <button
                type="button"
                className="submit"
                onClick={() => void submitTarget()}
                disabled={saving}
              >
                {saving ? "Saving…" : "Save"}
              </button>
            </div>
          </div>
        </div>
      )}

      {sheet === "feed" && (
        <div className="overlay" role="dialog" aria-modal="true">
          <div className="sheet">
            <h2>{editingId ? "Edit biberon" : "Biberon"}</h2>
            <div className="field">
              <div className="volume-header">
                <label htmlFor="feed-ml">Volume</label>
                <span className="volume-value" aria-live="polite">
                  {feedMl}
                  <span className="volume-unit"> ml</span>
                </span>
              </div>
              <input
                id="feed-ml"
                className="volume-slider"
                type="range"
                min={VOLUME_MIN}
                max={VOLUME_MAX}
                step={5}
                value={feedMl}
                onChange={(ev) => setFeedMl(Number(ev.target.value))}
                list="feed-ml-ticks"
                aria-valuemin={VOLUME_MIN}
                aria-valuemax={VOLUME_MAX}
                aria-valuenow={feedMl}
                aria-valuetext={`${feedMl} milliliters`}
              />
              <datalist id="feed-ml-ticks">
                {VOLUME_TICKS.map((v) => (
                  <option key={v} value={v} />
                ))}
              </datalist>
              <div className="volume-ticks" aria-hidden="true">
                <span className="volume-tick end" style={{ left: "0%" }}>
                  0
                </span>
                {VOLUME_TICKS.map((v) => (
                  <span
                    key={v}
                    className="volume-tick"
                    style={{ left: `${(v / VOLUME_MAX) * 100}%` }}
                  >
                    {v}
                  </span>
                ))}
                <span className="volume-tick end" style={{ left: "100%" }}>
                  150
                </span>
              </div>
            </div>
            <div className="field">
              <label htmlFor="feed-at">Time</label>
              <input
                id="feed-at"
                type="time"
                value={timePartFromDatetimeLocal(feedAt)}
                onChange={(ev) =>
                  setFeedAt(withTimePart(feedAt, ev.target.value))
                }
              />
            </div>
            {githubSave && (
              <div className="field">
                <label htmlFor="pw-f">Household password</label>
                <input
                  id="pw-f"
                  type="password"
                  autoComplete="current-password"
                  value={password}
                  onChange={(ev) => setPassword(ev.target.value)}
                />
              </div>
            )}
            <div className="sheet-actions">
              <button
                type="button"
                className="cancel"
                onClick={closeSheet}
                disabled={saving}
              >
                Cancel
              </button>
              <button
                type="button"
                className="submit"
                onClick={() => void submitFeed()}
                disabled={saving}
              >
                {saving ? "Saving…" : "Save"}
              </button>
            </div>
            {editingId && (
              <button
                type="button"
                className="delete-link"
                onClick={() => void deleteEditing()}
                disabled={saving}
              >
                Delete
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
