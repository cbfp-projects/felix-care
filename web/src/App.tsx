import { useCallback, useEffect, useMemo, useState } from "react";
import { canSaveToGitHub, fetchLog, newId, saveLog } from "./api/log";
import type { CareLog, DiaperKind, LogEntry } from "./types";
import {
  formatEntryTime,
  fromDatetimeLocalValue,
  toDatetimeLocalValue,
  todayKey,
} from "./time";
import "./App.css";

type Sheet = "diaper" | "feed" | null;

const VOLUME_CHIPS = [35, 50, 75, 90, 110];
const PASSWORD_KEY = "felix-care-household-secret";

function defaultNowLocal(): string {
  return toDatetimeLocalValue(new Date());
}

function defaultFeedStartLocal(): string {
  return toDatetimeLocalValue(new Date(Date.now() - 30 * 60 * 1000));
}

export default function App() {
  const [log, setLog] = useState<CareLog | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [sheet, setSheet] = useState<Sheet>(null);
  const [saving, setSaving] = useState(false);

  const [diaperKind, setDiaperKind] = useState<DiaperKind>("pee");
  const [diaperAt, setDiaperAt] = useState(defaultNowLocal);
  const [feedMl, setFeedMl] = useState(90);
  const [feedAt, setFeedAt] = useState(defaultFeedStartLocal);
  const [password, setPassword] = useState(
    () => localStorage.getItem(PASSWORD_KEY) ?? "",
  );

  const githubSave = canSaveToGitHub();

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

  const today = useMemo(() => {
    if (!log) return { ml: 0, feeds: 0, diapers: 0 };
    const key = todayKey(new Date().toISOString());
    let ml = 0;
    let feeds = 0;
    let diapers = 0;
    for (const e of log.entries) {
      if (todayKey(e.at) !== key) continue;
      if (e.type === "feed") {
        feeds += 1;
        ml += e.ml;
      } else {
        diapers += 1;
      }
    }
    return { ml, feeds, diapers };
  }, [log]);

  const recent = useMemo(() => (log?.entries ?? []).slice(0, 12), [log]);

  function openDiaper() {
    setDiaperKind("pee");
    setDiaperAt(defaultNowLocal());
    setSheet("diaper");
    setStatus(null);
  }

  function openFeed() {
    setFeedMl(90);
    setFeedAt(defaultFeedStartLocal());
    setSheet("feed");
    setStatus(null);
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
      setSheet(null);
      setStatus(githubSave ? "Saved to household log" : "Saved on this device");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Save failed");
    } finally {
      setSaving(false);
    }
  }

  async function submitDiaper() {
    if (!log) return;
    const entry: LogEntry = {
      id: newId("d"),
      type: "diaper",
      at: fromDatetimeLocalValue(diaperAt),
      kind: diaperKind,
    };
    await persist(
      { ...log, entries: [...log.entries, entry] },
      `care: diaper ${diaperKind}`,
    );
  }

  async function submitFeed() {
    if (!log) return;
    if (!Number.isFinite(feedMl) || feedMl <= 0) {
      setError("Enter a volume in ml");
      return;
    }
    const entry: LogEntry = {
      id: newId("f"),
      type: "feed",
      at: fromDatetimeLocalValue(feedAt),
      ml: Math.round(feedMl),
    };
    await persist(
      { ...log, entries: [...log.entries, entry] },
      `care: feed ${Math.round(feedMl)}ml`,
    );
  }

  return (
    <div className="app">
      <header className="header">
        <h1>Félix Care</h1>
        <div className="sub">
          Home {log?.homecoming ?? "…"} ·{" "}
          {githubSave ? "household sync" : "this device only"}
        </div>
      </header>

      <div className="actions">
        <button type="button" className="big diaper" onClick={openDiaper}>
          <strong>Diaper</strong>
          <span>pee / poop · time now</span>
        </button>
        <button type="button" className="big bottle" onClick={openFeed}>
          <strong>Biberon</strong>
          <span>ml · start −30 min</span>
        </button>
      </div>

      {error && <div className="banner error">{error}</div>}
      {status && <div className="banner ok">{status}</div>}
      {!githubSave && (
        <div className="banner info">
          Local mode — saves stay on this phone until GitHub sync is configured.
        </div>
      )}

      <section className="panel">
        <h2>Today</h2>
        <div className="today-stats">
          <div className="stat">
            <b>{today.ml}</b>
            <span>ml</span>
          </div>
          <div className="stat">
            <b>{today.feeds}</b>
            <span>feeds</span>
          </div>
          <div className="stat">
            <b>{today.diapers}</b>
            <span>diapers</span>
          </div>
        </div>
      </section>

      <section className="panel">
        <h2>Recent</h2>
        {loading && <div className="sub">Loading…</div>}
        {!loading && recent.length === 0 && (
          <div className="sub">Nothing logged yet</div>
        )}
        <ul className="list">
          {recent.map((e) => (
            <li key={e.id} className="row">
              <div>
                <div className="tag">{e.type === "feed" ? "biberon" : "diaper"}</div>
                <div>
                  {e.type === "feed"
                    ? `${e.ml} ml`
                    : e.kind === "pee"
                      ? "Pee"
                      : "Poop"}
                </div>
              </div>
              <div className="meta">{formatEntryTime(e.at)}</div>
            </li>
          ))}
        </ul>
      </section>

      {sheet === "diaper" && (
        <div className="overlay" role="dialog" aria-modal="true">
          <div className="sheet">
            <h2>Diaper</h2>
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
                onClick={() => setSheet(null)}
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
                {saving ? "Saving…" : "Submit"}
              </button>
            </div>
          </div>
        </div>
      )}

      {sheet === "feed" && (
        <div className="overlay" role="dialog" aria-modal="true">
          <div className="sheet">
            <h2>Biberon</h2>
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
                onClick={() => setSheet(null)}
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
                {saving ? "Saving…" : "Submit"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
