// May heavy work run now? A timetable, and a switch other software can set.
import { start } from "./choices.mjs";
const minutes = (hhmm) => { const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(hhmm); if (!m) throw new Error(`${hhmm}: give a time as 20:00`); return m[1] * 60 + +m[2]; };

/** Checks a timetable: [{ days: [0-6, Sunday 0], from, to }]. A window that ends before it starts runs past midnight. */
export function checkWindows(windows) {
  if (!Array.isArray(windows)) throw new Error("a timetable is a list");
  return windows.map(({ days, from, to }) => {
    if (!Array.isArray(days) || !days.length || !days.every((d) => Number.isInteger(d) && d >= 0 && d <= 6)) throw new Error("choose at least one day");
    if (minutes(from) === minutes(to)) throw new Error("a window must end at another time than it starts; for all day give 00:00 to 23:59");
    return { days: [...new Set(days)].sort(), from, to };
  });
}
export function inWindow(windows, now) {
  const at = now.getHours() * 60 + now.getMinutes(), day = now.getDay();
  return windows.some(({ days, from, to }) => {
    const a = minutes(from), b = minutes(to);
    if (a < b) return days.includes(day) && at >= a && at < b;
    // Past midnight, the window belongs to the day it began.
    return (days.includes(day) && at >= a) || (days.includes((day + 6) % 7) && at < b);
  });
}
/** { allowed, why }. The switch rules for `switchHours` after it was set. */
export function mayWork({ windows, always, flip }, now = new Date(), { switchHours } = start("power")) {
  if (flip && now - flip.at < switchHours * 3600_000 && now - flip.at >= 0) return { allowed: flip.on, why: "switch" };
  if (always) return { allowed: true, why: "always" };
  return { allowed: inWindow(windows, now), why: "timetable" };
}
