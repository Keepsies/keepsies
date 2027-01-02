"use strict";
const NAME = document.body.dataset.name, main = document.getElementById("main"), top_ = document.getElementById("top");
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
/** An element: el("p", { class: "x", onclick }, ...children). Text is never read as HTML. */
function el(tag, props = {}, ...children) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === false || v === null) continue;
    if (k.startsWith("on")) e[k] = v; else if (k in e && k !== "list") e[k === "class" ? "className" : k] = v; else e.setAttribute(k === "class" ? "class" : k, v === true ? "" : v);
  }
  e.append(...children.flat(3).filter((c) => c !== null && c !== undefined && c !== false)); return e;
}
const size = (n) => n >= 1e12 ? `${(n / 1e12).toFixed(1)} TB` : n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : n >= 1e6 ? `${Math.round(n / 1e6)} MB` : `${Math.ceil((n ?? 0) / 1e3)} KB`;
const ago = (t) => { if (!t) return "never"; const m = Math.floor((Date.now() - new Date(t)) / 60000); return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 2880 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`; };
let sayTimer; const say = (text) => { const s = document.getElementById("say"); s.textContent = text; clearTimeout(sayTimer); sayTimer = setTimeout(() => { s.textContent = ""; }, 6000); };
// Which of the person's machines the page shows: this one, or another through it.
let at = "", mine = null;
async function call(name, args = {}) {
  let r; try { r = await fetch(`${at}api/${name}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(args) }); } catch { throw new Error("This machine does not answer."); }
  const value = await r.json();
  if (r.status === 401 && name !== "pair") { start(); throw new Error("This device is not paired with this machine."); }
  if (!r.ok) throw new Error(value.error); return value;
}
/** A button that does one call, says how it went and draws the page again. */
const button = (label, work, { kind, done, ask } = {}) => el("button", { type: "button", class: kind, onclick: async (e) => {
  if (ask && !confirm(ask)) return;
  e.target.disabled = true; try { await work(); if (done) say(done); await draw(); } catch (x) { say(x.message); } e.target.disabled = false;
} }, label);
/** A form: `fields` are elements with a name; `work` gets their values. */
const form = (fields, label, work, done) => el("form", { onsubmit: async (e) => {
  e.preventDefault(); const b = e.submitter, wrong = e.target.querySelector("[role=alert]"); wrong.textContent = ""; if (b) b.disabled = true;
  try { await work(Object.fromEntries([...e.target.elements].filter((x) => x.name).map((x) => [x.name, x.type === "checkbox" ? x.checked : x.type === "number" ? x.valueAsNumber : x.value]))); if (done) say(done); e.target.contains(document.activeElement) && document.activeElement.blur(); await draw(); } catch (x) { wrong.textContent = x.message; say(x.message); }
  if (b) b.disabled = false;
} }, fields, el("p", { class: "bad", role: "alert" }), el("button", { class: "go" }, label));
const field = (label, props) => el("label", {}, label, el(props.rows ? "textarea" : "input", props));
/** The settings of one group, as the box lists them, but for those named. */
const choices = (group, ...not) => s.choices[group].filter((c) => !not.includes(c.name)).map(({ label, ...c }) => field(label, { type: "number", required: true, ...c }));
const check = (label, name, checked, onchange) => el("label", { class: "check" }, el("input", { type: "checkbox", name, checked, onchange }), label);
/** Folded away until asked for; it stays as it was left. */
const fold = (title, ...rest) => el("details", { open: !!shown[title], ontoggle: (e) => { shown[title] = e.target.open; } }, el("summary", {}, title), ...rest);
/** What few need to change. */
const more = (...rest) => fold("More choices", ...rest);
/** A sentence, however a program left it. */
const ended = (x) => /[.!?]$/.test(x) ? x : `${x}.`;
const card = (title, ...rest) => el("section", {}, title && el("h2", {}, title), ...rest);

let s, shown = {}, loaded; // loaded: which page this is, as the machine named it first
/** The pages for those who want more, listed at the end of Settings. */
const ADVANCED = { earn: ["Earnings", "price, promises and coin"], publish: ["Publish", "a folder as public files"], power: ["Power and mining", "cheap hours, and what may use them"], hosting: ["Hosting", "other people's apps"], node: ["Node", "the Lattice node inside"] };
/** A time to come, by the clock of the machine: today's by the hour alone. */
const soon = (t) => {
  const d = new Date(t), zone = { timeZone: s.zone }, day = (x) => x.toLocaleDateString("en", zone), far = t - Date.now() > 6 * 86400_000, at = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit", ...zone });
  return `${day(d) === day(new Date()) ? "" : `on ${d.toLocaleDateString("en", far ? { month: "long", day: "numeric", ...zone } : { weekday: "long", ...zone })} `}at ${at}${s.zone === Intl.DateTimeFormat().resolvedOptions().timeZone ? "" : `, ${s.zone}`}`;
};
/** The twelve words, numbered as they go on paper. */
const words = (key) => el("ol", { class: "key" }, key.split(" ").map((w) => el("li", {}, w)));
const HEAD = {
  none: ["Nothing is backed up yet", "warn"], started: ["Sent, and waiting to be checked", "warn"],
  safe: ["Your backups are safe", "good"], trouble: ["Something needs your attention", "bad"],
};
const pages = {
  files() {
    const home = s.safety.level === "started" && !s.places.some((p) => p.kind === "network" && p.saved), first = s.safety.level === "none" && s.busy?.what === "backup", earning = !s.busy && !s.storage.late && s.places.find((p) => p.error?.kind === "earning")?.error.message, stale = s.safety.level === "started" && s.places.find((p) => p.kind === "network" && p.saved && p.checked), hollow = s.safety.level === "safe" && empty(), held = s.storage.keepers.length, spare = s.storage.bears, growing = s.safety.level === "safe" && (!s.storage.full || s.storage.outOfReach), cut = s.storage.outOfReach, lostAt = Math.max(0, ...s.places.map((p) => p.lost?.at ?? 0)), [head, tone] = hollow ? ["Your folders are empty: nothing new is backed up", "warn"] : old() && s.safety.level === "none" && !s.busy && !s.started ? ["This machine is not backed up yet", "warn"] : stale ? ["Not checked lately", "warn"] : first ? [`${s.busy.sent ? "" : "Getting "}${s.busy.sent ? "Your" : "your"} ${s.places.some((p) => p.anew) ? "new" : "first"} backup ${s.busy.sent ? "is running" : "ready"}`, ""] : earning && !s.places.some((p) => p.saved) ? ["Your first backup starts soon", ""] : home ? ["Saved on your own disk only", "warn"] : growing && cut ? ["Backed up, but out of reach right now", "warn"] : growing ? [spare === null ? "Backed up" : spare ? `Backed up, and safe if ${spare === 1 ? "one machine fails" : `${spare} machines fail`}` : "Backed up, with nothing to spare", ""] : HEAD[s.safety.level], out = [];
    out.push(el("section", {}, el("h2", { class: tone }, head),
      !s.keyConfirmed && el("p", {}, `${NAME} keeps copies of your files on other people's machines, locked so that only you can open them. There is no account and no bill.`),
      ...s.safety.reasons.map((r) => el("p", { class: "bad" }, r)), s.safety.reasons.length > 0 && el("p", {}, "Nothing was changed in your own files."),
      ...(s.busy ? [] : s.places.filter((p) => p.error?.kind === "gone")).map((p) => button(s.places.length === 1 ? "Begin a new backup" : p.kind === "disk" ? `Begin a new backup at ${p.name}` : "Begin a new backup on the network", () => call("beginAnew", { id: p.id }), { kind: "go", ask: `Begin a new backup? It holds your files as they are now. Older versions and deleted files are not in it.${p.kind === "disk" ? " If you can still find that one, press Cancel and connect it or put it back first." : ""} Nothing is deleted.` })),
      ...(s.busy ? [] : s.places.filter((p) => p.error?.kind === "gone")).slice(0, 1).map(() => el("p", { class: "soft" }, "A new backup holds your files as they are now, without older versions and deleted files.")),
      ...(s.busy ? [] : s.places.filter((p) => p.anew && p.saved && !p.error)).map((p) => el("p", {}, p.anew === "kept" ? `Your old backup ${p.kind === "disk" ? `at ${p.name}` : "on the network"} was there after all. It goes on, with its older versions.` : `Your new backup ${p.kind === "disk" ? `at ${p.name}` : "on the network"} is made.${p.aside ? ` What was left of the old one is kept beside it, in the folder ${p.aside}.` : ""}`)), ...s.places.filter((p) => p.error && (p.error.raw ?? p.error.kind === "failed")).map((p) => fold(`What the program said about ${p.name}`, el("p", { class: "soft" }, p.error.message))), !s.busy && s.next && s.places.some((p) => p.error && !["earning", "gone", "wrongKey"].includes(p.error.kind) && s.tried > (p.saved ?? 0)) && el("p", {}, `The next try is${s.next > Date.now() ? ` ${soon(s.next)}` : " in a minute"}. "Back up now" does it at once.`), earning && el("p", {}, earning),
      s.safety.level === "safe" && el("p", {}, `${hollow ? "What was backed up before is still there. " : ""}Kept by ${spare === null ? "other people's machines" : others(held)}, each asked again and again to show that it still has its part.${bears(held)}`),
      growing && !cut && (held < s.storage.wanted || second()) && el("p", {}, `${held < s.storage.wanted ? `It is normal to have few while the network is young. Up to ${s.storage.wanted} are used: others are added by themselves when they join and suit it.` : ""}${second() ? " There is a second copy on your own disk." : ""}`),
      growing && !second() && !s.busy && el("p", {}, "For now, keep a second copy of what you cannot lose."),
      growing && !second() && !s.busy && s.disk && el("p", {}, button("Copy it to the connected disk", toDisk, { kind: "go" })),
      s.safety.level === "safe" && lostAt > 0 && el("p", {}, `Some older versions of your files, or files you deleted before, were lost where they were kept. That was noticed ${ago(lostAt)}. All of your last backup is there.`),
      !s.safety.reasons.length && s.places.some((p) => p.partly) && el("p", {}, "Some of your older backups cannot be read right now. That is looked into by itself."),
      home ? el("p", {}, "A fire or a thief would take the disk with this machine. ", s.storage.on ? "A copy away from home is on its way." : button("Keep a copy away from home too", () => call("useNetwork"), { kind: "go" })) : s.safety.level === "started" && el("p", {}, stale ? `The copy was last checked ${ago(stale.checked)}. That is tried again by itself, or press Check under Your copies.` : "It counts as safe once the copy was checked where it is kept. That happens by itself, soon after the backup."),
      first ? el("p", {}, s.busy.step ? `Now ${s.busy.step}.` : "Getting ready…") : s.busy ? el("p", {}, `Now: ${WHAT[s.busy.what]}${s.busy.place ? ` (${s.busy.place})` : ""}, began ${ago(s.busy.since)}${s.busy.step ? `. Now ${s.busy.step}` : ""}.`) : s.last && !earning && el("p", { class: s.last.ok ? "soft" : "bad" }, s.last.ok ? `${s.last.what === "backup" && s.places.some((p) => p.error) ? "Last tried" : "Last finished"}: ${WHAT[s.last.what]}, ${ago(s.last.at)}.${s.last.what === "restore" ? ` It is in restore/${s.last.result.name} in this machine's Acorndrop folder.` : ""}` : `${WHAT[s.last.what]} failed: ${s.last.error}`),
      s.busy?.sent && progress(s.busy.sent),
      (first || earning) && el("p", { class: "soft" }, "You can close this page. It goes on for as long as this machine is on and awake."),
      !s.busy && !(earning && !s.places.some((p) => p.saved)) && s.started && s.keyConfirmed && s.places.some((p) => p.error?.kind !== "gone") && el("div", { class: "row" }, el("span", { class: "soft" }, `Backs up every ${s.backupEvery > 1 ? `${s.backupEvery} days` : "day"} at ${String(s.backupHour).padStart(2, "0")}:00, ${s.zone}.`), button("Back up now", () => call("backUp"), { kind: s.places.some((p) => p.error?.kind === "gone") ? "" : "go" }))));
    if (!s.keyConfirmed) return shown.found ? [keyCard()] : [...out, ...(shown.newKey ? [keyCard()] : [haveCard(), protectCard()])];
    if (old()) {
      // Nothing else to say yet: then only what became of the old backup is said.
      if (!s.started && !s.safety.reasons.length && (s.busy ? s.busy.what === "find" : !s.last || s.last.what === "find" && s.last.ok)) out.length = 0;
      out.unshift(oldCard()); if (old().backups) out.push(backCard());
    }
    out.push(protectCard());
    if (s.places.length && !old()?.backups) out.push(backCard());
    if (s.started || s.storage.on) out.push(networkCard());
    if (s.places.some((p) => p.saved) || s.disk || (s.places.length && !s.started)) out.push(card("Your copies", el("ul", {}, s.places.map(placeRow)),
      s.disk && !s.places.some((p) => p.kind === "disk") && el("p", {}, button("Use the connected disk too", toDisk))));
    if (s.places.some((p) => p.saved)) out.push(drillCard());
    return out;
  },
  share() {
    const k = s.storage.keep, e = s.storage.errors, says = k.canName && k.forName !== false && k.nameThreads > 0 && (!k.on || k.forName === undefined); // what pressing the button starts
    if (!s.keyConfirmed) return [card("Share spare space", el("p", {}, "First choose what to protect under ", el("a", { href: "#files" }, "My files"), ". There you get twelve words to write on paper, and what you earn is kept behind them."))];
    return [card("Share this machine's spare space", el("p", {}, "One switch: other people's backups are kept here in locked pieces, and apps have their public files, such as a website, sent from here. What that earns pays for your own backup. Nothing of yours is shared."),
      k.on && el("p", { class: k.listed && k.burned ? "good" : "warn" }, !k.listed ? "Getting ready…" : k.burned ? `Sharing ${size(k.bytes + (k.web.on ? k.web.bytes : 0))}.` : k.forName ? "Ready. People come once this machine has a good name." : "Ready, but nobody will come yet: people come only to machines with a good name."), k.waits ? el("p", { class: "soft" }, "This machine first earns what its own backup costs, and then takes its place on the list.") : k.on && (e.keeping || e.coin) && el("p", { class: "warn" }, `${ended(e.keeping || e.coin)}${e.coin || e.network ? "" : " Your own files are not affected by this."}`), k.broken > 0 && el("p", { class: "bad" }, "This machine did not show a piece it was asked for in time. Nobody new comes until it does."), k.accounts > 0 && el("p", {}, `${k.accounts} ${k.accounts === 1 ? "person keeps" : "people keep"} something here, ${size(k.room)} in all.`),
      !k.canName ? !k.burned && el("p", {}, "People come only to machines with a good name, and this one cannot earn one by itself: it has no node. ", el("a", { href: "#earn" }, "How else")) : says && el("p", {}, "People come only to machines with a good name. Once you share, this machine earns one by working quietly in the background", s.power.windows.length ? ", in your cheap hours" : "", ". That uses some electricity. The first of it can take weeks, and it goes on while there is room nobody took, for a better name brings more people. What it earns that way goes into the name and cannot be had back. You can stop that work at any time and go on sharing."),
      k.canName && !says && el("p", {}, !k.forName || !k.nameThreads ? "It does no work for its name. " : k.working ? "It is working for its name now, and goes on while it has room nobody took. " : !k.names ? "All its room is taken, so it does not work for its name now. " : s.mining.on ? "You mine with this machine yourself, and what that finds is yours. You can use some of it for the name under Price, promises and earnings. " : "It waits to work for its name: what your own backup costs comes first, and it keeps to your hours. ", button(k.forName && k.nameThreads ? "Stop that work" : "Work for its name", () => call("nameWork", { on: !(k.forName && k.nameThreads) }))),
      form([field("Space to share, in GB", { name: "gigabytes", type: "number", min: 1, value: Math.round((k.on ? k.bytes + (k.web.on ? k.web.bytes : 0) : s.storage.spare ?? 0) / 1e9) || "", required: true })], k.on ? "Change" : "Share", (v) => call("share", { on: true, ...v }), "Saved."),
      k.on && el("p", {}, button("Stop sharing", () => call("share", { on: false }), { ask: "You take no one new. Keep this machine on until what it keeps now has run out: what was promised to those people still holds, paid or not." })),
      el("p", { class: "soft" }, "Keep this machine on and awake while you share: others rely on it. ", el("a", { href: "#earn" }, "Price, promises and earnings")))];
  },
  publish() {
    const n = s.storage;
    if (!n.canPublish) return [card("Publish", el("p", {}, s.keyConfirmed ? "This needs this machine's Lattice node." : ["First choose what to protect under ", el("a", { href: "#files" }, "My files"), ". There you get twelve words to write on paper, and what you pay with is kept behind them."]))];
    return [card("Publish a folder", el("p", {}, "A folder of one of your apps becomes a release: public files that keepers on the network hold and send to anyone who asks, such as a website. Each keeper is paid for the room at its price, and the rest of what you give goes to the fastest ones."),
      form([el("label", {}, "App", el("select", { name: "app" }, s.apps.map((a) => el("option", { value: a.name }, a.name)))), field("Folder inside it (empty: all of it)", { name: "path", spellcheck: false }), field("Coin for a block, for all keepers together", { name: "budget", type: "number", min: 0, step: "any", value: 0.003, required: true }),
        more(choices("publish"))], "Publish", (v) => call("publish", v), "Reading the files."), el("p", { class: "soft" }, `Paid from this machine's coin: ${number(n.coin ?? 0)}. Everything in the folder becomes public, and copies others make cannot be taken back.`)),
    n.published.map((r) => card(r.name, el("pre", {}, r.root), el("p", {}, `${size(r.bytes)}, ${r.budget} coin a block. ${r.keepers.length} ${r.keepers.length === 1 ? "keeper" : "keepers"}.`),
      r.keepers.map((m) => el("div", { class: "row" }, el("span", { class: "id" }, `${m.at}: ${m.speed === null ? "not measured yet" : m.speed ? `${size(m.speed)} a second` : "does not answer"}`))),
      el("p", {}, button("Withdraw", () => call("withdraw", { root: r.root }), { kind: "danger", ask: "This machine stops paying for it and lets it go. Keepers drop it when what they were paid runs out. Go on?" }))))];
  },
  earn() {
    const k = s.storage.keep, e = s.storage.errors;
    if (!s.keyConfirmed) return [card("Earnings", el("p", {}, "First choose what to protect under ", el("a", { href: "#files" }, "My files"), ". There you get twelve words to write on paper, and what you earn is kept behind them."))];
    return [card("Your offer", el("p", {}, "Other people's machines store encrypted pieces of their backups here and pay you in coin for the room, block by block. You cannot read what is in them."),
      k.on && el("p", { class: k.listed ? "good" : "warn" }, k.listed ? "On the public list." : "Not on the public list yet."), k.on && (e.keeping || e.coin) && el("p", { class: "bad" }, e.keeping || e.coin),
      form([field("Room to give, in GB", { name: "gigabytes", type: "number", min: 1, value: Math.round(k.bytes / 1e9), required: true }), field(`Your price: coin for a TB for a block${s.storage.usual ? ` (usual: ${s.storage.usual})` : ""}`, { name: "rate", type: "number", min: 0, step: "any", value: k.rate, required: true }), el("p", { class: "soft" }, `At ${k.rate} coin, 100 GB full of other people's pieces earns about ${number(k.rate * 0.1 * MONTH)} coin in 30 days. You are paid for the room they take, whether they fill it or not.`), more(choices("keeper"),
        el("p", { class: "soft" }, "Under 60 blocks to answer, an hour, a restart at the wrong time can cost you your name. The first three stand on the public list. Unless they choose otherwise, owners hire only those that take 4,320 blocks or fewer to answer and promise at least 20,160. Those you keep for already stay on the terms they came with. You keep what is here until every promise has ended, paid or not."))], k.on ? "Change" : "Offer it", (v) => call("offer", { on: true, ...v }), "Saved."),
      k.on && el("p", {}, button("Take no one new", () => call("offer", { on: false }), { ask: "You go off the list. Those you keep for now stay, and go on paying." })),
      el("p", { class: "soft" }, "It is a promise: keep this machine on. Whoever stores here can ask for proof at any time. A machine that cannot show a piece in the time it promised is marked for all to see, and is not hired again.")),
    (k.accounts > 0 || k.earned > 0) && card("So far", el("p", {}, `${number(k.earned)} coin earned. ${k.accounts} ${k.accounts === 1 ? "owner" : "owners"}, ${size(k.room)} of ${size(k.bytes)} taken, ${size(k.used)} filled.`), el("progress", { max: k.bytes, value: k.room, "aria-label": "room taken" }), k.late > 0 && el("p", { class: "warn" }, `Late with a proof on ${k.late} of the last ${Math.round(s.storage.remember / DAY)} days.`)),
    k.on && card("Serve public files for apps", el("p", {}, "Apps pay to have their public files, such as a website, held here and sent to their visitors. The room costs what you ask above. For sending, each app names what it gives, and gets that part of your line while it is busy. Anyone can read these files, and so can you."),
      !k.web.able && el("p", { class: "warn" }, "This needs this machine's Lattice node."), k.web.on && el("p", {}, `${k.web.releases} ${k.web.releases === 1 ? "release" : "releases"} held, ${size(k.web.used)} of ${size(k.web.bytes)}.`),
      form([field("Room for them, in GB", { name: "gigabytes", type: "number", min: 1, value: Math.round(k.web.bytes / 1e9) || "", required: true }), field("Its public address (empty: this machine opens a tunnel and finds its own)", { name: "address", type: "url", placeholder: "https://files.example.org", value: k.web.tunnel ? "" : k.web.at, spellcheck: false }), k.web.on && k.web.tunnel && el("p", { class: k.web.at ? "good" : "warn" }, k.web.at ? `Reached at ${k.web.at}` : "Opening a tunnel…"),
        el("p", { class: "soft" }, "A page can only fetch from an address with a certificate. With none of your own, this machine opens a tunnel through Cloudflare, which has a new address at each start and Cloudflare's terms. An address of yours must pass everything to port 8087. Tell the node how fast your line is (servingBandwidth, under Node), a little under what it really is.")], k.web.on ? "Change" : "Serve them", (v) => call("deliver", { on: true, ...v }), "Saved. The node starts again to announce the address."),
      k.web.on && el("p", {}, button("Take no new ones", () => call("deliver", { on: false }), { ask: "Releases held now go when what was paid for them runs out. Go on?" }))),
    (k.on || s.address) && card("Where others reach this machine", el("p", {}, "Other people's machines find a way here by themselves, from behind any router. Give an address only if you have one of your own that anyone can reach: it goes on the public list. Publish port 8089 in the Compose file for it."),
      form([field("Address (empty: it finds its own)", { name: "address", value: s.address, placeholder: "http://example.org:8089", spellcheck: false })], "Save", (v) => call("reach", v), "Saved.")),
    k.on && card("Servers you trust", el("p", {}, "With a server that you keep for and that keeps for you there is one count of who owes whom. Past what you let it owe, you take nothing more from it until it pays."),
      Object.entries(k.limits).map(([id, coin]) => el("div", { class: "row" }, el("span", { class: "id" }, `${id.slice(0, 10)}…${id.slice(-6)} may owe ${number(coin)} coin`), button("Remove", () => call("trust", { id, coin: null })))),
      form([field("Its name on the list", { name: "id", required: true, spellcheck: false }), field("Coin it may owe", { name: "coin", type: "number", min: 0, required: true })], "Let it owe that", (v) => call("trust", v), "Saved.")),
    s.storage.address && card("Your coin", el("p", {}, `${number(s.storage.coin)} coin. ${s.storage.short > 0 ? `${number(s.storage.short)} more are needed for your backup. ` : ""}What you earn comes here, and your backup is paid from it. Others can send coin to this address:`), el("pre", {}, s.storage.address)),
    card("Your name", el("p", {}, "Owners draw their keepers by chance. The more kindling a keeper has burned, the likelier it is drawn. One that burned none is never hired."), s.storage.errors.name && el("p", { class: "bad" }, `What it earned for its name could not be burned yet. It tries again by itself. ${s.storage.errors.name}`), k.forName && el("p", {}, "What this machine earns for its name goes to a wallet apart and is burned by itself. The kindling here is yours, and only you can burn it."),
      el("p", {}, `Burned: ${number(k.burned)}${k.burned ? `, ${(k.share * 100).toFixed(k.share < 0.01 ? 3 : 1)}% of all keepers'` : ""}. You have ${number(k.kindling)} kindling.`),
      k.kindling > 1 && form([field("Kindling to burn", { name: "amount", type: "number", min: 1, max: k.kindling - 1, required: true })], "Burn it", async (v) => { if (!confirm(`Burn ${v.amount} kindling? It is gone for good.`)) throw new Error("Nothing was burned."); await call("burn", v); }, "Burned. It counts once a block has it, in some minutes."),
      el("p", { class: "soft" }, "This machine gets kindling when it mines, or send some to this address:"), k.address && el("pre", {}, k.address))];
  },
  power() {
    const list = shown.windows ??= structuredClone(s.power.windows), m = s.mining;
    const why = { switch: "the switch says so", always: "it is set to any time", timetable: "the timetable says so" }[s.power.why];
    return [card("When power is cheap", el("p", {}, `Mining and backup checks ${s.power.allowed ? "may run now" : "wait now"}: ${why}. New backups never wait.`),
      check("Any time", "always", shown.always ?? s.power.always, (e) => { shown.always = e.target.checked; }),
      list.map((w, i) => el("fieldset", {}, el("legend", {}, "Cheap hours"), el("div", { class: "days" }, DAYS.map((d, n) => check(d, "", w.days.includes(n), (e) => { w.days = e.target.checked ? [...w.days, n] : w.days.filter((x) => x !== n); }))),
        el("div", { class: "row short" }, el("span"), field("From", { type: "time", value: w.from, onchange: (e) => { w.from = e.target.value; } }), field("To", { type: "time", value: w.to, onchange: (e) => { w.to = e.target.value; } }), button("Remove", async () => { list.splice(i, 1); })))),
      el("div", { class: "row" }, el("span"), button("Add hours", async () => { list.push({ days: [0, 1, 2, 3, 4, 5, 6], from: "20:00", to: "06:00" }); }),
        button("Save", async () => { await call("timetable", { windows: list, always: shown.always ?? s.power.always }); shown.windows = shown.always = undefined; }, { kind: "go", done: "Saved." }))),
    card("Mining", el("p", {}, m.running ? s.storage.short > 0 ? "Mining now, for what your backup costs, whatever the hours. To stop that, set the threads for it to 0 under My files, Where it is kept." : s.storage.keep.working ? "Mining now, for the good name that sharing needs. To stop that, see Share space." : "Mining now." : m.on ? "Waiting for cheap hours, or for the node to catch up." : "Off."),
      el("p", { class: "soft" }, "Uses spare power to look for Nexus blocks. A find is luck: at a processor's speed it can take weeks or never come, and it gets rarer as others join. It costs electricity every hour."),
      form([check("Mine", "on", m.on), field("Address to pay (empty: this machine makes one and backs up its key)", { name: "address", value: m.address, spellcheck: false }), field(`Processor threads, of ${m.cores}`, { name: "threads", type: "number", min: 1, max: m.cores, value: m.threads }), m.gpuImage && check("Use the graphics card instead", "gpu", m.gpu)], "Save", (v) => call("mining", v), "Saved."),
      (m.running || m.on || s.storage.late) && m.lines.length > 0 && el("pre", {}, m.lines.join("\n"))),
    card("Let other software decide", form(choices("power"), "Save", (v) => call("choose", { group: "power", ...v }), "Saved."), el("p", {}, "Home Assistant can turn this on for a low price or spare solar. It must say so again in time, or the timetable rules."), el("pre", {}, `POST ${location.origin}/api/power/switch\nAuthorization: Bearer ${s.power.switchToken}\nContent-Type: application/json\n\n{"on": true}`))];
  },
  hosting() {
    const h = s.hosting;
    return [card("Host other people's apps", el("p", {}, "Sells room on this machine for apps that run on their own chain, through Hearth. Buyers pay in Hearth's coin."),
      !h.canSell ? el("p", { class: "warn" }, "Hearth has no build for this processor yet: it needs an Intel or AMD one.") : [
        el("p", {}, { on: h.running ? "On sale." : "Starting.", closing: "Closed to new buyers. Serving what is paid for, then it stops.", off: "Off." }[h.state]),
        el("p", { class: "soft" }, "It is a promise: keep this machine on. It makes blocks for every chain it hosts all day, whatever the cheap hours, and opens a public address through Cloudflare. It needs a little of the coin to begin."),
        form([field("Price for one chain for a day", { name: "price", type: "number", min: 1, value: h.price })], h.state === "on" ? "Change the price" : "Put it on sale", (v) => call("hosting", { on: true, price: v.price })),
        h.state === "on" && el("p", {}, button("Stop selling", () => call("hosting", { on: false }), { ask: "No one new can buy. What is paid for is served to its end." })),
        h.lines.length > 0 && el("pre", {}, h.lines.join("\n"))])];
  },
  node() {
    const n = s.node;
    return [card("Lattice node", el("p", {}, n.running ? "Running." : `Stopped${n.lastExit ? ` (it ended with ${n.lastExit})` : ""}.`),
      el("ul", {}, n.chains.map((c) => el("li", { class: "row" }, el("span", {}, c.path), el("span", { class: "soft" }, c.synced ? `caught up at block ${c.height.toLocaleString()}` : `block ${c.height.toLocaleString()} of ${c.best.toLocaleString()}`)))),
      el("div", { class: "row" }, el("span"), n.running ? [button("Restart", () => call("node", { what: "restart" })), button("Stop", () => call("node", { what: "stop" }), { ask: "While it is stopped nothing is paid or looked after: a backup on the network ends when what is paid for runs out. Stop it?" })] : button("Start", () => call("node", { what: "start" }), { kind: "go" }))),
    card("Every setting", el("p", {}, el("a", { href: "lattice/", target: "_blank" }, "Open the node's own dashboard"), ". It asks for this token:"), el("pre", {}, n.token ?? ""), el("p", { class: "soft" }, "Wiping the node there does not touch any backup.")),
    card("Log", el("pre", {}, n.lines.join("\n")))];
  },
  settings() {
    return [card("This machine", form([field("Name", { name: "name", value: s.name, maxLength: 60 })], "Save", (v) => call("name", { ...v, address: s.address }), "Saved."),
      !s.local && el("p", { class: "soft" }, "Your machines find each other by your key and connect straight, encrypted, from behind any router. Never expose this page, port 8088, to the internet.")),
    s.keyConfirmed && card("Your key", el("p", {}, "Twelve words: the only way to open your backups if this machine is lost. Nobody can make them again."),
      shown.key ? [words(shown.key), button("Hide", async () => { shown.key = null; })] : form([], "Show", async (v) => { shown.key = (await call("showKey", v)).key; setTimeout(() => { shown.key = null; draw(); }, 60000); })),
    !s.local && card("Devices", el("p", {}, "Each phone or computer is paired once and then remembered. There is no password."),
      el("ul", {}, s.devices.map((d) => el("li", {}, `${d.name}, since ${new Date(d.at).toLocaleDateString()} `, button("Remove", () => call("unpair", { id: d.id }), { ask: "That device must be paired again to open this page." })))),
      shown.code ? el("p", {}, at ? "On the other device, open port 8088 of that machine and enter " : "On the other device, open this page and enter ", el("strong", {}, shown.code), ". It works once.") : button("Add a device", async () => { shown.code = (await call("pairCode")).code; })),
    card("Alerts", el("p", {}, s.alerts.url ? "Trouble is sent to your address." : s.alerts.screen && s.alerts.kind !== "off" ? "Trouble opens a window on this machine, until you answer it. Away from it you hear nothing: for that, have it sent to your phone." : "Off: trouble shows only on this page."), s.alerts.error && el("p", { class: "bad" }, `The last alert was not delivered: ${s.alerts.error}. It tries again every minute.`),
      form([el("label", {}, "Tell me of trouble by", el("select", { name: "kind", onchange: (e) => { e.target.form.elements.url.closest("label").hidden = !["ntfy", "webhook"].includes(e.target.value); } }, s.alerts.screen && el("option", { value: "screen", selected: !s.alerts.url && s.alerts.kind !== "off" }, "A window on this machine"), el("option", { value: "off", selected: !s.alerts.url && (s.alerts.kind === "off" || !s.alerts.screen) }, "Nowhere: only this page"), el("option", { value: "ntfy", selected: !!s.alerts.url && s.alerts.kind === "ntfy" }, "ntfy, an app for phones"), el("option", { value: "webhook", selected: !!s.alerts.url && s.alerts.kind === "webhook" }, "Home Assistant or another webhook"))),
        el("label", { hidden: !s.alerts.url }, "Its address", el("input", { name: "url", value: s.alerts.url, placeholder: "https://ntfy.sh/a-long-name-nobody-can-guess", spellcheck: false }))], "Save", (v) => call("alerts", v), "Saved."),
      el("p", { class: "soft" }, "An address gets a test message first, then hears when something needs you and when it is solved. Messages name your apps; anyone who knows an ntfy.sh address can read them.")),
    card("When to back up", form([choices("backup").slice(0, 2), more(choices("backup").slice(2))], "Save", (v) => call("choose", { group: "backup", ...v }), "Saved.")),
    card("Alert choices", form(choices("alerts"), "Save", (v) => call("choose", { group: "alerts", ...v }), "Saved.")),
    card("Advanced", el("p", { class: "soft" }, "Most people never need these."), el("ul", {}, Object.entries(ADVANCED).map(([k, [name, what]]) => el("li", {}, el("a", { href: `#${k}` }, name), el("span", { class: "soft" }, ` ${what}`)))), s.places.some((p) => p.saved) && ownFold())];
  },
};
const WHAT = { backup: "backing up", check: "checking a copy", practise: "a practice restore", tidy: "deleting old backups", restore: "restoring", drill: "a fire drill", publish: "publishing", find: "looking for your backup", mend: "making lost pieces again" };
const lasted = (ms) => ms < 60_000 ? `${Math.max(1, Math.round(ms / 1000))} seconds` : ms < 5_400_000 ? `${Math.round(ms / 60_000)} minutes` : `${(ms / 3600_000).toFixed(1)} hours`;
/** Adds up what there is, behind the page; the sizes it had stay until the new ones are in. */
/** Whether someone is typing, or has typed a key: then the page is not drawn anew under their hands. */
const typing = () => main.contains(document.activeElement) && document.activeElement.matches("input:not([type=checkbox]), textarea, select") || !s.keyConfirmed && [...main.querySelectorAll("input[name=key], input[name=end]")].some((x) => x.value);
/** Whether all that is chosen is known to hold nothing. What could not be read or asked is not known. */
const empty = () => { const w = shown.weight, on = s.apps.filter((a) => a.on); return !!w && on.length > 0 && on.every((a) => w.apps[a.name] === 0 && !w.closed.includes(a.name)); };
function weigh() { if (shown.weighing) return; shown.weighing = true; call("weigh").then((w) => { shown.weight = w; shown.weighed = Date.now(); }, (e) => { shown.weight ??= { apps: {}, closed: [] }; say(e.message); }).then(() => { shown.weighing = false; if (!typing()) return draw({ idle: true }); }).catch(() => {}); }
/** A folder as its owner knows it: from their own folder on. */
const short = (path) => s.home && (path === s.home || path.startsWith(`${s.home}/`)) ? `~${path.slice(s.home.length)}` : path;
const toggle = (label, checked, onchange) => el("label", { class: "check" }, el("input", { type: "checkbox", role: "switch", checked, onchange }), label);
/** Starts the first backup. It is for after the key: without one nothing could be opened again. */
async function protect() {
  if (!s.keyConfirmed) { shown.newKey = (await call("makeKey")).key; scrollTo(0, 0); return; }
  if (!s.places.some((p) => p.kind === "network")) await call("useNetwork"); await call("backUp"); say("Nothing more is needed from you. This page says when your files are safe.");
}
/** What is protected: all that was found, on unless its owner switched it off, and what it comes to. Before the first backup this is the whole first step. */
function protectCard() {
  if (!shown.weight || empty() && Date.now() - shown.weighed > 60_000) weigh();
  const w = shown.weight, n = s.storage, bytes = (a) => w?.apps[a.name], total = s.apps.reduce((sum, a) => sum + (a.on ? bytes(a) ?? 0 : 0), 0), again = async (work) => { try { await work(); await draw(); weigh(); } catch (x) { say(x.message); } };
  // What all of it would cost for the blocks paid ahead, against what this machine has: said as whether it can, never as a price.
  const needs = n.on && n.usual && n.coin !== undefined && w ? n.usual * total / 1e12 * n.times * n.ahead : null, pick = shown.pick, any = s.apps.some((a) => a.on) && !empty(), missing = old() && old().apps?.filter((name) => !s.apps.some((a) => a.on && a.name === name));
  return card(s.places.some((p) => p.saved) ? "What is protected" : "What to protect", !s.started && el("p", {}, s.apps.length ? `This is what was found on ${s.local && !at ? "this machine" : `${s.name}, not on the device you look from`}. Switch off what you do not want.` : "", any && " Nothing is sent before you press the button.", s.dialog && !at && " Your Mac may ask whether it may be read."),
    s.apps.length ? el("ul", {}, [...s.apps].sort((a, b) => (bytes(b) ?? 0) - (bytes(a) ?? 0)).map((a) => el("li", {}, el("div", { class: "row" }, toggle(a.name, a.on, (e) => again(() => call("chooseApp", { name: a.name, on: e.target.checked }))), el("span", { class: "soft" }, bytes(a) === undefined ? "adding up…" : size(bytes(a)))),
      w?.closed.includes(a.name) && el("p", { class: "warn" }, "This machine did not let Acorndrop read it. If it asked you and you said no, allow it under Privacy & Security, Files and Folders, in System Settings."),
      a.problems.map((p) => el("p", { class: "bad" }, p)), a.on && a.skipped.length > 0 && el("p", { class: "warn" }, `Left out: ${a.skipped.join(", ")}`),
      el("div", { class: "row" }, el("span", { class: "soft path" }, a.path ? short(a.path) : ""), a.on && button(shown[`app ${a.name}`] ? "Close" : "Choose what is in it…", async () => { shown[`app ${a.name}`] = !shown[`app ${a.name}`]; if (shown[`app ${a.name}`]) await openFolder(a.name, ""); }),
        a.added && button("Remove", () => again(() => call("removeFolder", { name: a.name })), { ask: "It is no longer backed up. What was backed up of it stays." })),
      shown[`app ${a.name}`] && folderList(a.name, "")))) : !s.home && el("p", {}, "Nothing was found. In the Compose file, put the folder that holds your apps' data in front of :/apps:ro."),
    s.home && (pick ? el("div", { class: "pick" }, el("h3", {}, "Add a folder"), el("p", { class: "soft path" }, pick.path === s.home ? "Your home folder" : short(pick.path)),
      el("ul", {}, pick.parent && el("li", {}, button("↑ Up", async () => { shown.pick = await call("browse", { path: pick.parent }); })),
        pick.folders.map((name) => { const path = `${pick.path.replace(/\/$/, "")}/${name}`; return el("li", { class: "row" }, button(name, async () => { shown.pick = await call("browse", { path }); }, { kind: "link" }), s.apps.some((a) => a.path === path) ? el("span", { class: "soft" }, "On the list") : button("Add", () => again(async () => { await call("addFolder", { path }); shown.pick = null; }))); }),
        !pick.folders.length && el("li", { class: "soft" }, "No folders in here.")),
      el("div", { class: "row" }, el("span"), button("Cancel", async () => { shown.pick = null; }), button("Add this folder", () => again(async () => { await call("addFolder", { path: pick.path }); shown.pick = null; }), { kind: "go" })))
      : el("p", {}, button("Add a folder", async () => {
        // On the machine itself its own folder dialog opens. Seen from another machine, or where there is none, the folders are listed here.
        if (!s.dialog || at) { shown.pick = await call("browse"); return; }
        say("Choose the folder in the window that opened. It may be behind this one."); const { name } = await call("pickFolder"); if (name) { say(s.started ? `${name} is protected.` : `${name} is on the list.`); weigh(); }
      }, { kind: !s.started && empty() && "go" }))),
    el("p", { class: "total" }, w ? `${size(total)}${s.places.some((p) => p.saved) ? "" : " to protect"}.` : "Adding up what there is…", needs !== null && total > 0 && !s.places.some((p) => p.saved) && (n.coin + (n.credit ?? 0) >= needs ? " This machine has what that takes." : n.earns ? " This machine earns what that takes by itself, with a little work, before it starts." : [" This machine has not earned what that takes yet. ", el("a", { href: "#earn" }, "Share its spare space"), " to earn it."])),
    !s.started && s.disk && el("p", {}, s.places.some((p) => p.kind === "disk") ? "Copies go to other people's machines and to the connected disk." : button("Keep a copy on the connected disk too", () => call("useDisk"))),
    empty() && el("p", { class: "warn" }, s.started ? "There is nothing in what you chose yet." : "What is switched on is empty, so there is nothing to protect yet. Add the folder your files are in."),
    !s.started && missing?.length > 0 && el("p", { class: "warn" }, `${missing.join(", ")}: in your earlier backup, and not chosen here. Get your files back first, then add where you put them.`),
    !s.started && any && el("p", {}, button("Protect these", protect, { kind: "go" })),
    !s.started && any && el("p", { class: "soft" }, !s.keyConfirmed && "Next you get twelve words to write on paper, so have a pen ready. ", n.earns && "You pay nothing: this machine does a little work for the network instead. That often takes minutes, and can take hours."),
    !s.started && s.keyConfirmed && !old() && el("p", {}, button("Look for an earlier backup", () => call("find")), el("span", { class: "soft" }, " If this machine takes the place of a lost one.")),
    !any && !s.keyConfirmed && el("p", {}, button("Only make my key", protect), el("span", { class: "soft" }, " To share space without backing anything up.")),
    el("p", { class: "soft" }, `Leave out what you could get again, such as films. The settings of ${NAME} itself always go with the rest.`));
}
/** The backup of a machine this one takes the place of, for as long as this one has none of its own. */
/** Whether a disk of its owner's has a good copy as well. */
const second = () => s.places.some((p) => p.kind === "disk" && p.saved && !p.error && !p.damage);
/** A copy on the connected disk, made at once where backups have begun. */
const toDisk = async () => { if (!s.places.some((p) => p.kind === "disk")) await call("useDisk"); if (s.started && !s.busy) await call("backUp"); };
/** How many of those that keep it can fail now. */
const bears = (held) => {
  const { bears: n, failed, silent, uneven, outOfReach } = s.storage, are = (k, one, many) => `${k} of them ${k === 1 ? one : many}`;
  if (outOfReach) return " Too few of them answer right now to get everything back. That may be your own connection. They are asked again by themselves.";
  if (n === null) return " How many have it, and how many of them can fail, is being counted.";
  return (uneven ? " Not all of them have their part yet." : "") + (failed ? ` ${are(failed, "has", "have")} not answered for longer than promised, and ${failed === 1 ? "counts" : "count"} as failed.` : "")
    + (n ? ` Any ${n === 1 ? "one" : n} ${failed ? "more" : "of them"} can fail${n === 1 ? "" : " at once"}, and all of your backup still comes back. If even more do, files can be lost.` : failed ? " If more fail, files can be lost." : held > 1 ? " All of them are still needed to bring it all back." : " Were that one gone, the backup would be too.")
    + (silent && !failed ? ` ${are(silent, "does", "do")} not answer right now, as when a machine at home sleeps.` : "");
};
const others = (n) => n === 1 ? "one other person's machine" : `${n} other people's machines`, old = () => s.storage.on && !s.places.some((p) => p.saved) && s.old;
function oldCard() {
  const o = s.old, n = s.storage;
  if (o.backups) return card(null, el("h2", { class: "good" }, "Your earlier backup was found"), el("p", {}, `From ${moment(o.newest)}, on ${others(o.found)}${o.apps.length ? `: ${o.apps.join(", ")}` : ""}.`),
    el("p", {}, button("Look through it", async () => { shown.hunt = { look: await call("look"), args: {} }; await draw(); document.getElementById("back").scrollIntoView({ behavior: "smooth" }); }, { kind: "go" })),
    !s.started && el("p", {}, n.blocks > 0 ? `It stays there for ${days(n.blocks)} more, and for as long as this machine goes on from it. ` : n.open && n.cost > 0 && el("span", { class: "bad" }, n.credit > 0 ? "Some of the machines that keep it are not paid any more: get your files back soon. " : "It is not paid for any more, and may be deleted soon: get your files back now. "), "Get your files back first. Then press Protect these, and new backups are added to it: nothing in it is replaced, and your paper stays the same."));
  if (s.busy?.what === "find" || !o.at) return card("Looking for your earlier backup", el("p", {}, n.open ? "Asking the machines on the network which of them know your key." : "Connecting to the network first. The first time this can take a while. You can close this page."));
  return card(null, el("h2", { class: "warn" }, o.error ? "Your earlier backup could not be read yet" : o.found ? "Your words are known, but no finished backup was found" : "No earlier backup was found yet"), el("p", {}, o.error ? ended(o.error) : o.found ? "The lost machine may never have finished one." : "The machines that keep it may be off just now, or it was made with other words.", " This machine looks again every hour."), el("p", {}, button("Look again now", () => call("find"))));
}
/** One file or folder back: by its name, or by looking through. */
const on = (t) => new Date(t).toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" });
const moment = (t) => new Date(t).toLocaleString(undefined, { day: "numeric", month: "long", year: "numeric", hour: "numeric", minute: "2-digit" });
function backCard() {
  const b = s.back, here = s.dialog && !at, show = async (args) => { shown.hunt = { look: await call("look", args), args }; };
  const get = (x, id) => call("getBack", { app: x.app, path: x.path, id, ask: here }).then(() => { if (here) say("The window to choose a folder may be behind this one."); });
  const row = (x, versions, gone) => { const key = `v ${x.app}/${x.path}`; shown[key] ??= versions[0].id; return el("li", {}, el("div", { class: "row" }, el("span", {}, el("strong", {}, x.path.split("/").pop() || x.app), x.folder ? " (folder)" : ""), button("Get it back", () => get(x, shown[key]), { kind: "go" })),
    el("p", { class: "soft" }, `In ${[x.app, ...x.path.split("/").slice(0, -1)].filter(Boolean).join(" › ")}. `, gone && el("span", { class: "good" }, `Deleted or moved since ${on(versions[0].time)}. It is still here.`)),
    versions.length > 1 ? el("label", {}, `${versions.length} versions`, el("select", { onchange: (e) => { shown[key] = e.target.value; } }, versions.map((v, i) => el("option", { value: v.id, selected: v.id === shown[key] }, `${i ? "Earlier" : gone ? "Last" : "Newest"}: ${moment(v.time)}${x.folder ? "" : `, ${size(v.bytes)}`}${v.place ? `, ${v.place}` : ""}`)))) : el("p", { class: "soft" }, `As it was on ${moment(versions[0].time)}${x.folder ? "" : `, ${size(versions[0].bytes)}`}.`)); };
  const h = shown.hunt, l = h?.look, crumbs = l?.backup && [h.args.app, ...(h.args.path ? h.args.path.split("/") : [])];
  return card("Get files back", el("span", { id: "back" }), el("p", {}, old()?.backups ? "From your earlier backup: one file, or a whole folder." : "Deleted or changed something? Get it back, or an older version of it."), !old() && s.old?.apart && s.old.backups > 0 && el("p", {}, el("strong", {}, "The backup of the machine before this one was found. "), `It goes up to ${moment(s.old.newest)}. `, s.storage.before ? `You find it here too. ${s.storage.before.blocks > 0 ? `It is paid for ${days(s.storage.before.blocks)} more. ` : s.storage.before.cost > 0 ? "It is not paid for any more, and may be deleted soon. " : ""}Get back what you need from it: this machine does not keep it any longer.` : "It cannot be read just now. This machine looks for it again every hour."), !old() && s.old && !s.old.backups && !s.old.joined && el("p", { class: "soft" }, "No backup of a machine before this one was found. This machine looks again every hour."), b && !(b.at && b.at === shown.read) && el("p", { class: b.state === "failed" ? "bad" : b.state === "done" ? "good" : "" }, {
      asking: `Choose where to put ${b.name}, in the window that opened.`, getting: `Getting ${b.name} back…`, failed: `${b.name} did not come back: ${b.error}`,
      done: b.where && shown.taken === b.at ? `${b.name} goes to the downloads of this device, as one zip file. If it does not arrive whole, save it again.` : b.where && !b.folder ? `${b.name}${b.time ? `, as it was on ${moment(b.time)},` : ""} is in ${short(b.where).replace(/^~\//, "").replace(/^~$/, "your home folder")}.` : shown.taken === b.at ? `${b.name} was sent to the downloads of this device.` : `${b.name}, as it was on ${moment(b.time)}, is ready. Press the button to save it.` }[b.state], ["asking", "getting"].includes(b.state) && [" ", button("Cancel", () => call("stopBack"))]),
    b?.state === "done" && b.id && b.at !== shown.read && el("p", {}, el("a", { class: "go", href: `${at}back/${b.id}`, download: b.name, onclick: () => { shown.taken = b.at; setTimeout(() => draw().catch(() => {}), 500); } }, "Save it on this device"), b.folder && el("span", { class: "soft" }, " As one zip file.")),
    b?.state === "done" && b.folder && el("p", { class: "soft" }, `What you got back also lies on ${s.name}, apart from your own files, in ${short(b.where)}. `, button("Clear it away there", () => call("dropBack", { id: b.id }), { ask: "Clear away what was just got back? Your own files and your backup stay as they are." })),
    form([field("Part of its name", { name: "name", autocomplete: "off", spellcheck: false, required: true, value: h?.name ?? "" })], "Find it", async ({ name }) => { say("Looking through every backup…"); shown.read = b?.at; shown.hunt = { name, ...(await call("seek", { name })) }; say(""); }),
    el("p", {}, button("Or look through your backups", () => show({}))),
    h?.found && (h.found.length ? el("ul", {}, h.found.map((x) => row(x, x.versions, x.gone))) : el("p", {}, `Nothing called "${h.name}" was found. Try a shorter part of the name.`)), (h?.missed ?? l?.missed)?.length > 0 && el("p", { class: "warn" }, `Not everywhere was looked in. ${(h.missed ?? l.missed).join(" ")} `, h.found && button("Keep looking", async () => { say("Looking everywhere, however long it takes…"); const name = h.name; shown.hunt = { name, ...(await call("seek", { name, patient: true })) }; say(""); })), h?.more > 0 && el("p", { class: "warn" }, `And ${number(h.more)} more. Type more of the name.`),
    l && el("div", { class: "pick" }, crumbs && el("p", {}, button("All", () => show({}), { kind: "link" }), crumbs.map((c, i) => [" › ", button(c, () => show({ ...h.args, path: crumbs.slice(1, i + 1).join("/") }), { kind: "link" })])),
      l.backup && el("label", {}, "As it was on", el("select", { onchange: (e) => { const id = e.target.value; show({ ...h.args, id }).then(() => draw(), (x) => { say(x.message); return draw(); }); } }, l.backups.map((v) => el("option", { value: v.id, selected: v.id === l.backup.id }, `${moment(v.time)}${v.place ? `, ${v.place}` : ""}`)))), l.backups?.length === 1 && el("p", { class: "soft" }, s.places.some((p) => p.partly) ? "The only backup of this that can be read right now." : "The only backup of this so far."),
      el("ul", {}, l.things.map((x) => { const name = x.path.split("/").pop() || x.app; return el("li", { class: "row" }, x.folder ? button(`${name} ›`, () => show({ app: x.app, path: x.path, id: l.backup?.id }), { kind: "link" }) : el("span", {}, name, " ", el("span", { class: "soft" }, `${size(x.bytes)}, changed ${on(x.changed)}`)),
        !x.folder && button("Other dates", async () => { const v = await call("versions", { app: x.app, path: x.path }); shown.hunt = { name: name, found: [v], more: 0, missed: v.missed }; }), l.backup && button("Get it back", () => get(x, l.backup.id))); }), !l.things.length && el("li", { class: "soft" }, l.backups?.length > 1 ? "Nothing in here on this date. Choose an earlier one above." : "Nothing in here.")),
      l.backup && el("p", {}, button(here ? "Get this whole folder back" : "Get this whole folder, to save it here", () => get({ app: h.args.app, path: h.args.path ?? "" }, l.backup.id)))),
    el("p", { class: "soft" }, "Nothing you have is replaced: if the name is taken, the date is put behind it."));
}
/** What this program itself wrote down goes with every backup. It holds keys, so it is not among the files that are looked through. */
function ownFold() {
  return fold(`The settings of ${NAME} itself, from a backup`, el("p", {}, `Not your files: those are under My files. This is what ${NAME} keeps about ${s.name}, such as its name, your choices and its keys. Getting it back puts a copy in a new folder there and changes nothing. Whoever can read that folder can read the keys.`),
    s.places.filter((p) => p.saved).map((p) => { const list = shown[`own ${p.id}`]; return [el("p", {}, button(s.places.length > 1 ? `Show those on ${p.name}` : "Show them", async () => { shown[`own ${p.id}`] = (await call("snapshots", { id: p.id })).snapshots.filter((x) => x.app === "_box"); })),
      list && el("ul", {}, list.length ? list.slice(0, 60).map((x) => el("li", { class: "row" }, el("span", {}, moment(x.time)), button("Get it back", () => call("restore", { id: p.id, snapshot: x.id }), { done: "My files says where it is, when it is there." }))) : el("li", {}, "None there yet."))]; }));
}
/** Proof that everything comes back, and how long it takes. */
function drillCard() {
  const from = s.places.filter((p) => p.saved);
  return card("Fire drill", el("p", {}, "If this machine died today, would everything come back? This gets all of it back with only the key on your paper, opens the databases, times it, and deletes it again. Nothing you have is changed."),
    from.filter((p) => p.drill).map(({ name, drill: d }) => el("div", {},
      el("h3", { class: d.failed.length ? "bad" : d.gaps.length ? "warn" : "good" }, d.failed.length ? `Failed: not everything came back from ${name}` : d.gaps.length ? `Passed in part: ${name}` : `Passed: everything came back from ${name}`),
      d.apps.length > 0 && el("p", {}, `${size(d.bytes)} in ${lasted(d.ms)}, as it was on ${new Date(d.asOf).toLocaleString()}: ${d.apps.join(", ")}.${d.databases ? ` Databases opened: ${d.databases}.` : ""}`),
      d.failed.map((x) => el("p", { class: "bad" }, x)), d.gaps.map((x) => el("p", { class: "warn" }, x)), el("p", { class: "soft" }, `Done ${ago(d.at)}.`))),
    s.busy?.what === "drill" ? el("div", { class: "row" }, el("span", {}, `Running, began ${ago(s.busy.since)}${s.busy.step ? `. Now ${s.busy.step}` : ""}.`), button("Stop", () => call("stopDrill")))
    : form([el("label", {}, "Get it back from", el("select", { name: "id" }, from.map((p) => el("option", { value: p.id }, p.name)))), field("Your key, from the paper", { name: "key", autocomplete: "off", spellcheck: false, required: true })], "Start the drill", (v) => call("drill", v), "Started."),
    el("p", { class: "soft" }, "It downloads everything, which can take hours. The daily backup waits until it ends."));
}
function keyCard() {
  if (shown.newKey) return card("Write these twelve words on paper", el("p", {}, "They are your key: they open your copies on any machine, if this one is gone. Whoever finds them can open your files too, so keep the paper safe. Nobody can make them again. While this machine works you can see them in Settings."), words(shown.newKey),
    form([field("Type the last two words, from the paper", { name: "end", autocomplete: "off", required: true })], s.apps.some((a) => a.on) && !empty() ? "I have it on paper, protect my files" : "I have it on paper", async (v) => { await call("confirmKey", v); shown.newKey = null; s.keyConfirmed = true; scrollTo(0, 0); say("Your key is made."); try { if (s.apps.some((a) => a.on) && !empty()) await protect(); } catch (x) { say(x.message); } }),
    el("p", {}, button("Back", async () => { shown.newKey = null; })));
  return card(shown.found.length ? "Your machines" : "Is this your only machine now?", shown.found.length ? el("p", {}, "These hold that key and answer now.") : el("p", {}, "The words are right. If you lost the only machine you had, go on, and its backup is looked for. If you still have another, turn it on first, then press Back and try again, so that the two do not get in each other's way."),
    el("p", {}, button(shown.found.length ? "Add this machine to them" : "Yes, look for my backup", async () => { await call("join", { key: shown.key2 }); shown.found = shown.key2 = null; }, { kind: "go" })),
    shown.found.map((m) => el("p", {}, button(`Take the place of ${m.name}, which is lost`, async () => { await call("join", { key: shown.key2, replace: m.n }); shown.found = shown.key2 = null; }, { ask: `${m.name} must never run again with this key.` }))),
    el("p", {}, button("Back", async () => { shown.found = shown.key2 = null; })));
}
/** For one who has a key from another machine, or from paper. */
const haveCard = () => el("section", {}, fold("Lost your computer, or already have your twelve words?", el("p", {}, "With the twelve words on your paper, your files come back from the machines that keep them. They also add this machine to others of yours."),
  form([field("Your twelve words", { name: "key", autocomplete: "off", spellcheck: false, required: true })], "Go on", async (v) => { shown.found = (await call("lookFor", v)).machines; shown.key2 = v.key; })));
const openFolder = async (app, path) => { const key = `in ${app}/${path}`; try { shown[key] = (await call("folders", { app, path })).folders; } catch (e) { shown[key] = `This folder could not be read, so it may not be protected: ${ended(e.message)}`; } };
/** An app's folders, opened one level at a time. */
function folderList(app, path) {
  const list = shown[`in ${app}/${path}`] ?? "Looking…", again = async (f) => { try { await f(); await openFolder(app, path); await draw(); weigh(); } catch (x) { say(x.message); } };
  if (typeof list === "string") return el("p", { class: "warn" }, list);
  if (!list.length) return el("p", { class: "soft" }, "No folders in here. Its files are all included.");
  return el("ul", { class: "in" }, list.map((f) => { const key = `in ${app}/${f.path}`; return el("li", {}, el("div", { class: "row" }, check(`${f.path.split("/").pop()} (${size(f.bytes)}${f.partly ? ", in part" : ""})`, "", f.on, (e) => again(() => call("chooseFolder", { app, path: f.path, on: e.target.checked }))),
    f.on && button(shown[key] ? "Close" : "Open", async () => { if (shown[key]) shown[key] = null; else await openFolder(app, f.path); })), f.on && shown[key] && folderList(app, f.path)); }));
}
/** How far a backup is, and about how long it still takes at the speed it had so far. */
function progress({ done, total, since }) {
  const took = Date.now() - since, left = done > 0 && took > 10_000 ? took * (total - done) / done : null;
  return [el("progress", { max: total, value: done, "aria-label": "how much is done" }), el("p", {}, `${size(done)} of ${size(total)}${left ? `, about ${lasted(left)} left` : ""}`)];
}
const DAY = 1440, MONTH = 30 * DAY; // blocks
const days = (blocks) => { const n = Math.floor(blocks / DAY); return n > 730 ? `about ${number(n / 365)} years` : n === 1 ? "about a day" : n ? `about ${number(n)} days` : "less than a day"; };
const number = (n) => n === undefined ? "…" : Math.floor(n).toLocaleString();
/** Where the backup is kept: one line in plain words, and what it costs and who keeps it folded away. */
function networkCard() {
  const n = s.storage, held = n.keepers.length, kept = s.places.some((p) => p.kind === "network" && p.saved), look = !held && n.open && !old() && el("p", {}, button("Look for my backup", () => call("find"), { done: "Looking for it." }), el("span", { class: "soft" }, " For a new machine with an old key."));
  if (!n.on) return card("Where it is kept", el("p", {}, s.places.some((p) => p.kind === "disk") ? "Only on your own disk so far. It can also be kept away from home: " : "Nowhere yet. It can be kept away from home: ", "locked with your key, in pieces, on many other people's machines. None of them can read it, and it comes back even when many of them are gone."), button("Keep it on the network", () => call("useNetwork"), { kind: "go" }));
  const wrong = Object.entries(n.errors).filter(([k]) => !["keeping", "name"].includes(k)).map(([, x]) => x);
  // Hired and paid comes before the first piece is sent: only a backup that went through whole is kept there.
  const many = `${held} other people's ${held === 1 ? "machine" : "machines"}`, line = held && !kept ? (s.busy?.what === "backup" ? `On its way to ${many}. Not safe there yet.` : old()?.backups ? `Your earlier backup is on ${many}, locked with your key.` : `${many} ${held === 1 ? "is" : "are"} ready to keep it, locked with your key: none of them can open it. Nothing is there yet.`) : held ? `On ${many}, encrypted.${n.blocks > 0 ? n.earns && !n.late && !wrong.length ? ` This machine keeps it paid for. Were this machine gone, it would stay there for ${days(n.blocks)} more: before then, give a new machine your key and press Protect these.` : ` Paid for ${days(n.blocks)}.` : ""}${second() ? " There is a copy on your own disk too." : ""}` : !n.open ? "Connecting to the network. The first time this can take a while." : wrong.length ? "The network does not answer. This machine keeps trying." : "Connected. Nothing is kept there yet.";
  return card("Where it is kept", el("p", { class: held && wrong.length ? "warn" : "" }, held && wrong.length ? `${line} The network does not answer right now. This machine keeps trying.` : line), !s.started && look,
    el("details", { open: !!shown.network, ontoggle: (e) => { shown.network = e.target.open; } }, el("summary", {}, "Details and cost"),
      el("p", {}, `${kept && s.safety.level !== "safe" && n.bears !== null ? `${bears(held).trim()} ` : ""}Each file is cut into pieces for up to ${n.wanted} machines${n.stretch > 1 ? ": the more machines keep it, the more can fail" : ""}. When one fails, its pieces are made again from the others, as long as enough are left. The room it takes is paid for in coin, block by block. Coin is what machines here earn by working: no bank or card is involved.`),
      wrong.map((x) => el("p", { class: "bad" }, x)),
      n.open && el("p", {}, `${number(n.coin)} coin. ${n.cost ? `Your backup costs about ${number(Math.ceil(n.cost * MONTH))} in 30 days: with what is already paid, enough for ${(n.coin + n.credit) / n.cost > 3650 * DAY ? "many years" : days((n.coin + n.credit) / n.cost)}.` : ""}`),
      n.blocks > 0 && el("p", {}, `Paid for ${number(n.blocks)} more blocks, ${days(n.blocks)}.`),
      n.open && el("p", { class: "soft" }, `${n.hireable} keepers can be hired. ${kept ? `${held} hold your backup.` : `${held} are ready for yours.`}${n.dropped ? ` ${n.dropped} let go because they failed or went away.` : ""}`),
      n.open && el("p", { class: "soft" }, el("a", { href: "#earn" }, "Your coin")),
      form([field(`The most to pay: coin for a TB for a block (empty: ${n.over} times the usual${n.usual ? `, ${n.usual}` : ""})`, { name: "maxRate", type: "number", min: 0, step: "any", value: n.maxRate ?? "" }), choices("network").slice(0, 1), el("p", { class: "soft" }, "More blocks keep your backup safe for longer if you lose this machine. Coin paid ahead does not come back if a keeper fails. Under 14,400, some ten days, a short time without this machine can end it, and you pay more often."),
        more(choices("network", "ahead"), el("p", { class: "soft" }, "The stricter these are, the fewer keepers there are to hire."))], "Save", (v) => call("useNetwork", { ...v, maxRate: v.maxRate || null }), "Saved."),
      s.started && look));
}
function placeRow(p) {
  return el("li", {}, el("h3", {}, p.name), el("p", { class: "soft" }, !p.saved && old()?.backups && p.kind === "network" ? "Holds your earlier backup, and nothing of this machine yet." : p.error?.kind === "gone" ? "No backup is there now." : `Saved ${ago(p.saved)}. Checked ${ago(p.checked)}. Practice restore ${ago(p.practised)}.`),
    p.damage && !p.damage.of && el("p", { class: "bad" }, p.kind === "disk" ? "Damaged." : p.damage.proven || !p.look ? "Part of it can no longer be read." : "The last check failed. It is checked again by itself."),
    el("div", { class: "acts" },
      button("Check", () => call("check", { id: p.id })),
      p.kind === "disk" && button("Delete old backups", () => call("tidy", { id: p.id }), { ask: "Keeps 7 daily, 4 weekly and 12 monthly backups. Go on?" })),
    // Folded away: a thumb that looks for a backup must not find this, and who looks for it reads first what it does.
    fold(p.kind === "disk" ? `Stop using ${p.name}` : "Stop keeping it on the network", el("p", {}, p.kind === "disk" ? "This machine writes nothing more to it. The copy stays on the disk, and your files here are not touched." : "This machine stops paying. The machines that keep it delete it once what was paid and what they promised have run out, after about two weeks at least. Your files here are not touched.", s.places.length === 1 && " It is the only copy, so nothing is backed up after that."),
      button("Stop", () => call("removePlace", { id: p.id }), { kind: "danger", ask: p.kind === "disk" ? "Stop using this disk?" : "Stop keeping your backup on the network?" })));
}
// A button that is drawn anew under a finger loses the press, or another one gets it: drawing waits for the click, which a touch screen sends
// some time after the finger is lifted. No click may come at all, so it never waits for long.
let pressed = null, lift = () => {}, limit;
const hold = (ms) => { clearTimeout(limit); pressed ??= new Promise((r) => { lift = () => { clearTimeout(limit); pressed = null; r(); }; }); limit = setTimeout(() => lift(), ms); };
addEventListener("pointerdown", () => hold(2000), true);
addEventListener("pointerup", () => pressed && hold(300), true);
addEventListener("pointercancel", () => lift(), true);
addEventListener("click", () => setTimeout(() => lift()), true);
addEventListener("keydown", (e) => { if (!e.repeat && [" ", "Enter"].includes(e.key) && e.target.matches?.("button, summary, [type=checkbox]")) hold(2000); }, true);
addEventListener("keyup", () => setTimeout(() => lift()), true);
/** Shows how things are now. `idle`: nobody asked for it, so it gives way to someone who began to type meanwhile. */
async function draw({ idle } = {}) {
  s = await call("status"); while (pressed) await pressed; if (idle && typing()) return; const page = Object.hasOwn(pages, location.hash.slice(1)) ? location.hash.slice(1) : "files", deep = Object.hasOwn(ADVANCED, page);
  if (!at) { mine = s.machine; loaded ??= s.page; }
  const others = s.machines.length > 1 && el("select", { "aria-label": "Machine", onchange: (e) => { at = Number(e.target.value) === mine ? "" : `m/${e.target.value}/`; shown = {}; draw().catch((x) => { at = ""; say(x.message); draw(); }); } }, s.machines.map((m) => el("option", { value: m.n, selected: m.n === s.machine }, m.n === mine ? `${m.name} (this machine)` : m.name)));
  top_.replaceChildren(el("h1", {}, s.name), others || "", el("nav", {}, Object.entries({ files: "My files", share: ["Share space", s.storage.keep.trouble && el("span", { class: "warn", title: "Needs a look" }, " ●")], settings: "Settings" }).map(([k, v]) => el("a", { href: `#${k}`, "aria-current": k === (deep ? "settings" : page) && "page" }, ...[v].flat()))));
  main.replaceChildren(...[deep && el("p", {}, el("a", { href: "#settings" }, "‹ Settings")), pages[page]()].flat().flat().filter(Boolean)); later();
}
async function start() {
  const h = await call("hello"); if (h.local) { await call("enter", { tz: Intl.DateTimeFormat().resolvedOptions().timeZone }); return draw(); }
  top_.replaceChildren(el("h1", {}, h.setUp ? h.name : `Set up ${NAME}`));
  main.replaceChildren(card(h.setUp ? "Pair this device" : null, el("p", {}, h.setUp ? "Enter the code this machine shows now: on the Settings page of a device already paired, or in this machine's log. You do this once for each device." : "Enter the code in this machine's log. This device is then remembered: there is no password."),
    form([field("Code", { name: "code", inputMode: "numeric", autocomplete: "off", required: true }), !h.setUp && field("A name for this machine", { name: "name", value: "My machine", required: true }), field("A name for this device", { name: "device", value: navigator.userAgentData?.platform || navigator.platform || "A device", required: true })].filter(Boolean),
      "Pair", async (v) => { await call("pair", { ...v, tz: Intl.DateTimeFormat().resolvedOptions().timeZone }); await draw(); })));
}
addEventListener("hashchange", () => { shown = {}; draw().catch((e) => say(e.message)); });
// Kept fresh, and sooner while something runs, but never under someone's fingers.
let next; function later() { clearTimeout(next); next = setTimeout(() => { later(); if (s && !document.hidden && !main.contains(document.activeElement) && !typing() && !shown.windows?.length) draw({ idle: true }).then(() => { if (!at && s.page !== loaded && !shown.newKey && !typing()) location.reload(); }).catch(() => {}); }, s?.busy || ["asking", "getting"].includes(s?.back?.state) ? 1500 : 10000); }
draw().catch(() => start().catch((e) => say(e.message)));
