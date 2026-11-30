import { useCallback, useEffect, useMemo, useState } from "react";
import { canSaveToGitHub, fetchLog, newId, saveLog } from "./api/log";
import type { CareLog, DiaperKind, LogEntry } from "./types";
import {
  dayKey,
  formatDayHeading,
  formatEntryTime,
  fromDatetimeLocalValue,
  isoToDatetimeLocal,
  shiftDayKey,
  toDatetimeLocalValue,
} from "./time";
import "./App.css";

type Sheet = "diaper" | "feed" | null;

type DayTotals = { ml: number; feeds: number; diapers: number };

const VOLUME_CHIPS = [35, 50, 75, 90, 110];
const PASSWORD_KEY = "felix-care-household-secret";
const TREND_DAYS = 7;

function defaultNowLocal(): string {
  return toDatetimeLocalValue(new Date());
}

function defaultFeedStartLocal(): string {
  return toDatetimeLocalValue(new Date(Date.now() - 30 * 60 * 1000));
}

function emptyTotals(): DayTotals {
  return { ml: 0, feeds: 0, diapers: 0 };
}

function totalsForDay(entries: LogEntry[], key: string): DayTotals {
  const t = emptyTotals();
  for (const e of entries) {
    if (dayKey(e.at) !== key) continue;
    if (e.type === "feed") {
      t.feeds += 1;
      t.ml += e.ml;
    } else {
      t.diapers += 1;
    }
  }
  return t;
}

function TrendSparks({
  series,
  selectedKey,
  onSelect,
}: {
  series: { key: string; label: string; ml: number; feeds: number; diapers: number }[];
  selectedKey: string;
  onSelect: (key: string) => void;
}) {
  const maxMl = Math.max(1, ...series.map((s) => s.ml));
  const maxFeeds = Math.max(1, ...series.map((s) => s.feeds));
  const maxDiapers = Math.max(1, ...series.map((s) => s.diapers));

  return (
    <div className="trends" aria-label="7-day trends">
      {(
        [
          { id: "ml", label: "ml", max: maxMl, get: (s: (typeof series)[0]) => s.ml },
          {
            id: "feeds",
            label: "feeds",
            max: maxFeeds,
            get: (s: (typeof series)[0]) => s.feeds,
          },
          {
            id: "diapers",
            label: "diapers",
            max: maxDiapers,
            get: (s: (typeof series)[0]) => s.diapers,
          },
        ] as const
      ).map((row) => (
        <div key={row.id} className="trend-row">
          <span className="trend-label">{row.label}</span>
          <div className="trend-bars">
            {series.map((s) => {
              const v = row.get(s);
              const h = Math.max(v > 0 ? 12 : 2, Math.round((v / row.max) * 36));
              return (
                <button
                  key={s.key}
                  type="button"
                  className={`trend-bar ${s.key === selectedKey ? "active" : ""}`}
                  style={{ height: h }}
                  title={`${s.label}: ${v}`}
                  onClick={() => onSelect(s.key)}
                />
              );
            })}
          </div>
        </div>
      ))}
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

  const [diaperKind, setDiaperKind] = useState<DiaperKind>("pee");
  const [diaperAt, setDiaperAt] = useState(defaultNowLocal);
  const [feedMl, setFeedMl] = useState(90);
  const [feedAt, setFeedAt] = useState(defaultFeedStartLocal);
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
    function onVisible() {
      if (document.visibilityState === "visible" && !saving) {
        void load();
      }
    }
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [load, saving]);

  const dayTotals = useMemo(
    () => (log ? totalsForDay(log.entries, viewDay) : emptyTotals()),
    [log, viewDay],
  );

  const dayEntries = useMemo(() => {
    if (!log) return [];
    return log.entries
      .filter((e) => dayKey(e.at) === viewDay)
      .sort((a, b) => b.at.localeCompare(a.at));
  }, [log, viewDay]);

  const trendSeries = useMemo(() => {
    const entries = log?.entries ?? [];
    const out: {
      key: string;
      label: string;
      ml: number;
      feeds: number;
      diapers: number;
    }[] = [];
    for (let i = TREND_DAYS - 1; i >= 0; i -= 1) {
      const key = shiftDayKey(today, -i);
      const t = totalsForDay(entries, key);
      out.push({
        key,
        label: formatDayHeading(key, today),
        ...t,
      });
    }
    return out;
  }, [log, today]);

  function closeSheet() {
    setSheet(null);
    setEditingId(null);
  }

  function openDiaper() {
    setEditingId(null);
    setDiaperKind("pee");
    setDiaperAt(defaultNowLocal());
    setSheet("diaper");
    setStatus(null);
  }

  function openFeed() {
    setEditingId(null);
    setFeedMl(90);
    setFeedAt(defaultFeedStartLocal());
    setSheet("feed");
    setStatus(null);
  }

  function openEdit(entry: LogEntry) {
    setEditingId(entry.id);
    setStatus(null);
    if (entry.type === "feed") {
      setFeedMl(entry.ml);
      setFeedAt(isoToDatetimeLocal(entry.at));
      setSheet("feed");
    } else {
      setDiaperKind(entry.kind);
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
    };
    const entries = editingId
      ? log.entries.map((e) => (e.id === editingId ? entry : e))
      : [...log.entries, entry];
    setViewDay(dayKey(at));
    await persist(
      { ...log, entries },
      editingId ? `care: edit diaper ${diaperKind}` : `care: diaper ${diaperKind}`,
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

  async function deleteEditing() {
    if (!log || !editingId) return;
    if (!window.confirm("Delete this entry?")) return;
    await persist(
      { ...log, entries: log.entries.filter((e) => e.id !== editingId) },
      "care: delete entry",
    );
  }

  const dayTitle = formatDayHeading(viewDay, today);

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
      </div>

      {error && <div className="banner error">{error}</div>}
      {status && <div className="banner ok">{status}</div>}

      <section className="panel">
        <TrendSparks
          series={trendSeries}
          selectedKey={viewDay}
          onSelect={setViewDay}
        />

        <div className="day-nav">
          <button
            type="button"
            className="nav-btn"
            aria-label="Previous day"
            onClick={() => setViewDay((d) => shiftDayKey(d, -1))}
          >
            ‹
          </button>
          <button
            type="button"
            className="day-title"
            onClick={() => setViewDay(today)}
            title="Jump to today"
          >
            {dayTitle}
          </button>
          <button
            type="button"
            className="nav-btn"
            aria-label="Next day"
            disabled={viewDay >= today}
            onClick={() =>
              setViewDay((d) => {
                const next = shiftDayKey(d, 1);
                return next > today ? today : next;
              })
            }
          >
            ›
          </button>
        </div>

        <div className="today-stats">
          <div className="stat">
            <b>{dayTotals.ml}</b>
            <span>ml</span>
          </div>
          <div className="stat">
            <b>{dayTotals.feeds}</b>
            <span>feeds</span>
          </div>
          <div className="stat">
            <b>{dayTotals.diapers}</b>
            <span>diapers</span>
          </div>
        </div>
      </section>

      <section className="panel">
        <h2>{dayTitle}</h2>
        {loading && <div className="sub">Loading…</div>}
        {!loading && dayEntries.length === 0 && (
          <div className="sub">Nothing logged</div>
        )}
        <ul className="list">
          {dayEntries.map((e) => (
            <li key={e.id}>
              <button type="button" className="row-btn" onClick={() => openEdit(e)}>
                <div>
                  <div className="tag">
                    {e.type === "feed" ? "biberon" : "diaper"}
                  </div>
                  <div>
                    {e.type === "feed"
                      ? `${e.ml} ml`
                      : e.kind === "pee"
                        ? "Pee"
                        : "Poop"}
                  </div>
                </div>
                <div className="meta">{formatEntryTime(e.at)}</div>
              </button>
            </li>
          ))}
        </ul>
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
              <label htmlFor="diaper-at">Time</label>
              <input
                id="diaper-at"
                type="datetime-local"
                value={diaperAt}
                onChange={(ev) => setDiaperAt(ev.target.value)}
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

      {sheet === "feed" && (
        <div className="overlay" role="dialog" aria-modal="true">
          <div className="sheet">
            <h2>{editingId ? "Edit biberon" : "Biberon"}</h2>
            <div className="field">
              <label htmlFor="feed-ml">Volume (ml)</label>
              <input
                id="feed-ml"
                type="number"
                min={1}
                step={5}
                value={feedMl}
                onChange={(ev) => setFeedMl(Number(ev.target.value))}
              />
              <div className="chips">
                {VOLUME_CHIPS.map((v) => (
                  <button
                    key={v}
                    type="button"
                    className={`chip ${feedMl === v ? "active" : ""}`}
                    onClick={() => setFeedMl(v)}
                  >
                    {v}
                  </button>
                ))}
              </div>
            </div>
            <div className="field">
              <label htmlFor="feed-at">Start time</label>
              <input
                id="feed-at"
                type="datetime-local"
                value={feedAt}
                onChange={(ev) => setFeedAt(ev.target.value)}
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
