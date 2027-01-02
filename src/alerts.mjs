// Tells the owner about trouble, away from the page: through ntfy, or as JSON
// to a webhook such as Home Assistant's.
import { start } from "./choices.mjs";
const DAY = 24 * 3600_000;

export async function send({ kind, url }, title, message, ok = false) {
  const r = await fetch(url, { method: "POST", signal: AbortSignal.timeout(15_000), redirect: "error",
    ...(kind === "ntfy" ? { headers: { title: encodeHeader(title), tags: ok ? "white_check_mark" : "warning" }, body: message }
      : { headers: { "content-type": "application/json" }, body: JSON.stringify({ title, message, ok }) }) });
  await r.body?.cancel();
  if (!r.ok) throw new Error(`it answered ${r.status}`);
}
/** A header holds plain ASCII; ntfy reads the rest encoded as in mail. */
const encodeHeader = (t) => /^[\x20-\x7e]*$/.test(t) ? t : `=?UTF-8?B?${Buffer.from(t).toString("base64")}?=`;

/**
 * What to say now. `known` is what was seen before: { key: { since, told, text } }.
 * A patient issue, such as keepers being away, is told once it has lasted
 * `tellAfter` days; any other at once; and each again every `tellAgain`.
 * One that takes the place of another (`instead`: its key) does not make that one solved.
 * Returns { known, tell: [text], fixed }: `known` as it is once that is sent.
 */
export function news(known, issues, now = Date.now(), { tellAfter, tellAgain } = start("alerts")) {
  const next = {}, tell = [];
  for (const { key, text, patient } of issues) {
    const was = known[key] ?? { since: now, told: 0 };
    const due = was.told ? now - was.told >= tellAgain * DAY : !patient || now - was.since >= tellAfter * DAY;
    if (due) tell.push(text);
    next[key] = { since: was.since, told: due ? now : was.told, text };
  }
  const gone = Object.entries(known).filter(([key, k]) => k.told && !next[key] && !issues.some((x) => x.instead === key));
  return { known: next, tell, fixed: gone.map(([, k]) => k.text) };
}
