import { normalizeFeedTargets } from "../feedTarget";
import type { CareLog, LogEntry } from "../types";
import {
  assertHouseholdSecret,
  canSaveToGitHub,
  fetchJsonFile,
  fetchLocalJson,
  isGitHubConfigured,
  putJsonFile,
} from "./github-contents";

const LOG_PATH = "data/log.json";
const LOCAL_KEY = "felix-care-log-v1";

let remoteSha: string | null = null;

export { canSaveToGitHub };

function sortEntries(entries: LogEntry[]): LogEntry[] {
  return [...entries].sort((a, b) => b.at.localeCompare(a.at));
}

function normalize(log: CareLog): CareLog {
  return {
    ...log,
    version: 1,
    entries: sortEntries(log.entries),
    feedTargets: normalizeFeedTargets(log.feedTargets),
  };
}

function readLocalOverride(): CareLog | null {
  try {
    const raw = localStorage.getItem(LOCAL_KEY);
    if (!raw) return null;
    return normalize(JSON.parse(raw) as CareLog);
  } catch {
    return null;
  }
}

function writeLocalOverride(log: CareLog): void {
  localStorage.setItem(LOCAL_KEY, JSON.stringify(log));
}

export async function fetchLog(): Promise<CareLog> {
  if (canSaveToGitHub()) {
    const { sha, data } = await fetchJsonFile<CareLog>(LOG_PATH);
    remoteSha = sha;
    return normalize(data);
  }

  const local = readLocalOverride();
  if (local) return local;

  if (isGitHubConfigured()) {
    // Read-only GitHub without write token — still try Contents with no auth fails;
    // fall back to bundled mock.
  }

  const data = await fetchLocalJson<CareLog>("data/log.json");
  return normalize(data);
}

export async function saveLog(
  log: CareLog,
  householdPassword: string | null,
  commitMessage: string,
): Promise<CareLog> {
  const next = normalize({
    ...log,
    updatedAt: new Date().toISOString(),
  });

  if (canSaveToGitHub()) {
    assertHouseholdSecret(householdPassword ?? "");
    if (!remoteSha) {
      const current = await fetchJsonFile<CareLog>(LOG_PATH);
      remoteSha = current.sha;
    }
    await putJsonFile(LOG_PATH, next, remoteSha, commitMessage);
    const refreshed = await fetchJsonFile<CareLog>(LOG_PATH);
    remoteSha = refreshed.sha;
    writeLocalOverride(next);
    return normalize(refreshed.data);
  }

  writeLocalOverride(next);
  return next;
}

export function newId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}
