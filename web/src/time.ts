/** Local datetime-local value from a Date */
export function toDatetimeLocalValue(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Parse datetime-local as local wall time → ISO with offset */
export function fromDatetimeLocalValue(value: string): string {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) {
    throw new Error("Invalid time");
  }
  const offsetMin = -d.getTimezoneOffset();
  const sign = offsetMin >= 0 ? "+" : "-";
  const abs = Math.abs(offsetMin);
  const oh = String(Math.floor(abs / 60)).padStart(2, "0");
  const om = String(abs % 60).padStart(2, "0");
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:00${sign}${oh}:${om}`;
}

export function formatEntryTime(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

/** Clock only — day already shown in the day nav */
export function formatClock(iso: string): string {
  return new Date(iso).toLocaleTimeString(undefined, {
    hour: "numeric",
    minute: "2-digit",
  });
}

export function dayKey(isoOrDate: string | Date): string {
  const d = typeof isoOrDate === "string" ? new Date(isoOrDate) : isoOrDate;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** @deprecated use dayKey */
export const todayKey = dayKey;

export function parseDayKey(key: string): Date {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(y, m - 1, d, 12, 0, 0, 0);
}

export function shiftDayKey(key: string, deltaDays: number): string {
  const d = parseDayKey(key);
  d.setDate(d.getDate() + deltaDays);
  return dayKey(d);
}

export function formatDayHeading(key: string, today = dayKey(new Date())): string {
  if (key === today) return "Today";
  if (key === shiftDayKey(today, -1)) return "Yesterday";
  return parseDayKey(key).toLocaleDateString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
  });
}

export function isoToDatetimeLocal(iso: string): string {
  return toDatetimeLocalValue(new Date(iso));
}

/** HH:MM for `<input type="time">` */
export function toTimeValue(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function timePartFromDatetimeLocal(value: string): string {
  const m = value.match(/T(\d{2}:\d{2})/);
  return m ? m[1]! : "12:00";
}

/** Keep the calendar day; replace hours:minutes */
export function withTimePart(datetimeLocal: string, timeHHMM: string): string {
  const day = datetimeLocal.slice(0, 10);
  return `${day}T${timeHHMM}`;
}

export function dayAndTimeToDatetimeLocal(day: string, timeHHMM: string): string {
  return `${day}T${timeHHMM}`;
}
