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
  e.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false)); return e;
}
const size = (n) => n >= 1e12 ? `${(n / 1e12).toFixed(1)} TB` : n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : `${Math.ceil((n ?? 0) / 1e6)} MB`;
const ago = (t) => { if (!t) return "never"; const m = Math.floor((Date.now() - new Date(t)) / 60000); return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 2880 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`; };
let sayTimer; const say = (text) => { const s = document.getElementById("say"); s.textContent = text; clearTimeout(sayTimer); sayTimer = setTimeout(() => { s.textContent = ""; }, 6000); };
async function call(name, args = {}) {
  let r; try { r = await fetch(`api/${name}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(args) }); } catch { throw new Error("This box does not answer."); }
  const value = await r.json();
  if (r.status === 401 && name !== "login" && name !== "showKey") { start(); throw new Error("Sign in again."); }
  if (!r.ok) throw new Error(value.error); return value;
}
/** A button that does one call, says how it went and draws the page again. */
const button = (label, work, { kind, done, ask } = {}) => el("button", { type: "button", class: kind, onclick: async (e) => {
  if (ask && !confirm(ask)) return;
  e.target.disabled = true; try { await work(); if (done) say(done); await draw(); } catch (x) { say(x.message); } e.target.disabled = false;
} }, label);
/** A form: `fields` are elements with a name; `work` gets their values. */
const form = (fields, label, work, done) => el("form", { onsubmit: async (e) => {
  e.preventDefault(); const b = e.submitter; if (b) b.disabled = true;
  try { await work(Object.fromEntries([...e.target.elements].filter((x) => x.name).map((x) => [x.name, x.type === "checkbox" ? x.checked : x.type === "number" ? x.valueAsNumber : x.value]))); if (done) say(done); e.target.contains(document.activeElement) && document.activeElement.blur(); await draw(); } catch (x) { say(x.message); }
  if (b) b.disabled = false;
} }, fields, el("button", { class: "go" }, label));
const field = (label, props) => el("label", {}, label, el(props.rows ? "textarea" : "input", props));
const check = (label, name, checked, onchange) => el("label", { class: "check" }, el("input", { type: "checkbox", name, checked, onchange }), label);
const card = (title, ...rest) => el("section", {}, title && el("h2", {}, title), ...rest);

let s, shown = {};
const HEAD = {
  none: ["Nothing is backed up yet", "warn"], started: ["Backed up, but not yet to another home", "warn"], one: ["One checked copy in another home. Add one more.", "warn"],
  safe: ["Your backups are safe", "good"], trouble: ["Something needs your attention", "bad"],
};
const pages = {
  backup() {
    const [head, tone] = HEAD[s.safety.level], out = [];
    out.push(el("section", {}, el("h2", { class: tone }, head),
      ...s.safety.reasons.map((r) => el("p", { class: "bad" }, r)),
      s.safety.level === "safe" && el("p", {}, `${s.safety.good} copies in other homes, each read back and checked.`),
      s.safety.level === "started" && el("p", {}, "A copy counts once another home has it and it was read back. The first check runs within a day of the first backup, or press Check."),
      s.busy ? el("p", {}, `Now: ${WHAT[s.busy.what]}${s.busy.place ? ` (${s.busy.place})` : ""}, began ${ago(s.busy.since)}${s.busy.step ? `. Now ${s.busy.step}` : ""}.`) : s.last && el("p", { class: s.last.ok ? "soft" : "bad" }, s.last.ok ? `Last: ${WHAT[s.last.what]}, ${ago(s.last.at)}.${s.last.what === "restore" ? ` It is in restore/${s.last.result.name} in this box's data folder.` : ""}` : `${WHAT[s.last.what]} failed: ${s.last.error}`),
      s.started && s.keyConfirmed && s.places.length > 0 && el("div", { class: "row" }, el("span", { class: "soft" }, `Backs up every day at ${String(s.backupHour).padStart(2, "0")}:00, ${s.zone}.`), button("Back up now", () => call("backUp"), { kind: "go" }))));
    if (!s.keyConfirmed) { out.push(keyCard()); return out; }
    if (!s.started && s.places.length) out.push(startCard());
    out.push(card("Where your backups go", el("p", { class: "soft" }, "Two other homes, so that one can fail. Whoever keeps them cannot read them."),
      el("ul", {}, s.places.map(placeRow)),
      form([field("Invitation from a friend who has Keepsies too", { name: "invitation", rows: 2, placeholder: "keepsies1.…", required: true })], "Connect", async (v) => { say("Finding their box. This can take half a minute."); const r = await call("addPlace", v); setTimeout(() => say(r.problem ? `Added, but not connected yet: ${r.problem}` : `Connected to ${r.name}.`), 100); }),
      s.disk && !s.places.some((p) => p.kind === "disk") && el("p", {}, button("Use the connected disk too", () => call("addPlace", { disk: true })))));
    if (s.places.some((p) => p.saved)) out.push(drillCard());
    out.push(card("What is backed up", s.apps.length ? el("ul", {}, s.apps.map((a) => el("li", {}, check(a.name, a.name, a.on, async (e) => { try { await call("chooseApp", { name: a.name, on: e.target.checked }); await draw(); } catch (x) { say(x.message); } }), a.problems.map((p) => el("p", { class: "bad" }, p)), a.on && a.skipped.length > 0 && el("p", { class: "warn" }, `Not backed up: ${a.skipped.join(", ")}`),
        a.on && button(shown[`app ${a.name}`] ? "Close folders" : "Choose folders…", async () => { shown[`app ${a.name}`] = !shown[`app ${a.name}`]; if (shown[`app ${a.name}`]) await openFolder(a.name, ""); }), shown[`app ${a.name}`] && folderList(a.name, "")))) : el("p", {}, "No apps were found. In the Compose file, put the folder that holds your apps' data in front of :/apps:ro."),
      el("p", { class: "soft" }, "Leave out what you could get again, such as films, or footage: it fills your friends' disks."),
      el("p", { class: "soft" }, "This box's own settings and keys are backed up too.")));
    out.push(card("Recovery key", el("p", {}, "The only way to open your backups if this box is lost. Nobody can make it again."),
      shown.key ? el("pre", { class: "key" }, shown.key) : form([field("Your password, to show it", { name: "password", type: "password", autocomplete: "current-password" })], "Show", async (v) => { shown.key = (await call("showKey", v)).key; setTimeout(() => { shown.key = null; draw(); }, 60000); })));
    return out;
  },
  others() {
    return [card("Keep a friend's backups", el("p", {}, "They get their own space, up to the limit you give. You cannot read what is in it."),
      form([field("Whose?", { name: "name", required: true, maxLength: 60 }), field("Space, in GB", { name: "gigabytes", type: "number", min: 1, value: 200, required: true })], "Make an invitation", async (v) => { shown.invitation = (await call("invite", v)).invitation; })),
    shown.invitation && card("Send them this", el("p", {}, "It is a password: send it privately. They paste it into their own box."), el("pre", {}, shown.invitation), button("Copy", () => navigator.clipboard ? navigator.clipboard.writeText(shown.invitation) : Promise.reject(new Error("Select and copy it by hand: browsers allow this button only over https.")), { done: "Copied." }), " ", button("Done", async () => { shown.invitation = null; })),
    s.people.length > 0 && card("Whose backups you keep", el("ul", {}, s.people.map((p) => el("li", {}, el("h3", {}, p.name), el("progress", { max: p.bytes, value: p.used, "aria-label": "space used" }), el("p", { class: "soft" }, `${size(p.used)} of ${size(p.bytes)}. Last backup ${ago(p.last)}.${p.tidyUntil > Date.now() ? ` They may delete old backups until ${new Date(p.tidyUntil).toLocaleString()}.` : ""}`),
      el("div", { class: "row" }, el("span"), button("Show invitation", async () => { shown.invitation = (await call("invitation", { id: p.id })).invitation; }),
        button("New invitation", async () => { shown.invitation = (await call("renew", { id: p.id })).invitation; }, { ask: "Their old invitation stops working. Their backup stays. Go on?" }),
        button("Allow tidying for a day", () => call("allowTidy", { id: p.id }), { ask: `For 24 hours, ${p.name} can delete old backups. Allow it only if they asked you themselves.` }),
        button("Delete", async () => { const name = prompt(`This deletes ${p.name}'s backup for good. Tell them first. Type their name to delete it.`); if (name !== null) await call("removePerson", { id: p.id, name }); }, { kind: "danger" }))))))];
  },
  power() {
    const list = shown.windows ??= structuredClone(s.power.windows), m = s.mining;
    const why = { switch: "the switch says so", always: "it is set to any time", timetable: "of the timetable" }[s.power.why];
    return [card("When power is cheap", el("p", {}, `Mining and backup checks ${s.power.allowed ? "may run now" : "wait now"}: ${why}. New backups never wait.`),
      check("Any time", "always", shown.always ?? s.power.always, (e) => { shown.always = e.target.checked; }),
      list.map((w, i) => el("fieldset", {}, el("legend", {}, "Cheap hours"), el("div", { class: "days" }, DAYS.map((d, n) => check(d, "", w.days.includes(n), (e) => { w.days = e.target.checked ? [...w.days, n] : w.days.filter((x) => x !== n); }))),
        el("div", { class: "row short" }, el("span"), field("From", { type: "time", value: w.from, onchange: (e) => { w.from = e.target.value; } }), field("To", { type: "time", value: w.to, onchange: (e) => { w.to = e.target.value; } }), button("Remove", async () => { list.splice(i, 1); })))),
      el("div", { class: "row" }, el("span"), button("Add hours", async () => { list.push({ days: [0, 1, 2, 3, 4, 5, 6], from: "20:00", to: "06:00" }); }),
        button("Save", async () => { await call("timetable", { windows: list, always: shown.always ?? s.power.always }); shown.windows = shown.always = undefined; }, { kind: "go", done: "Saved." }))),
    card("Mining", el("p", {}, m.running ? "Mining now." : m.on ? "Waiting for cheap hours, or for the node to catch up." : "Off."),
      el("p", { class: "soft" }, "Uses spare power to look for Nexus blocks. A find is luck: at a processor's speed it can take weeks or never come, and it gets rarer as others join. It costs electricity every hour."),
      form([check("Mine", "on", m.on), field("Address to pay (empty: this box makes one and backs up its key)", { name: "address", value: m.address, spellcheck: false }), field(`Processor threads, of ${m.cores}`, { name: "threads", type: "number", min: 1, max: m.cores, value: m.threads }), m.gpuImage && check("Use the graphics card instead", "gpu", m.gpu)], "Save", (v) => call("mining", v), "Saved."),
      m.running && el("pre", {}, m.lines.join("\n"))),
    card("Let other software decide", el("p", {}, "Home Assistant can turn this on for a low price or spare solar. It must say so again within the hour, or the timetable rules."), el("pre", {}, `POST ${location.origin}/api/power/switch\nAuthorization: Bearer ${s.power.switchToken}\nContent-Type: application/json\n\n{"on": true}`))];
  },
  hosting() {
    const h = s.hosting;
    return [card("Host other people's apps", el("p", {}, "Sells room on this box for apps that run on their own chain, through Hearth. Buyers pay in Hearth's coin."),
      !h.canSell ? el("p", { class: "warn" }, "Hearth has no build for this processor yet: it needs an Intel or AMD one.") : [
        el("p", {}, { on: h.running ? "On sale." : "Starting.", closing: "Closed to new buyers. Serving what is paid for, then it stops.", off: "Off." }[h.state]),
        el("p", { class: "soft" }, "It is a promise: keep the box on. It makes blocks for every chain it hosts all day, whatever the cheap hours, and opens a public address through Cloudflare. It needs a little of the coin to begin."),
        form([field("Price for one chain for a day", { name: "price", type: "number", min: 1, value: h.price })], h.state === "on" ? "Change the price" : "Put it on sale", (v) => call("hosting", { on: true, price: v.price })),
        h.state === "on" && el("p", {}, button("Stop selling", () => call("hosting", { on: false }), { ask: "No one new can buy. What is paid for is served to its end." })),
        h.lines.length > 0 && el("pre", {}, h.lines.join("\n"))])];
  },
  node() {
    const n = s.node;
    return [card("Lattice node", el("p", {}, n.running ? "Running." : `Stopped${n.lastExit ? ` (it ended with ${n.lastExit})` : ""}.`),
      el("ul", {}, n.chains.map((c) => el("li", { class: "row" }, el("span", {}, c.path), el("span", { class: "soft" }, c.synced ? `caught up at block ${c.height.toLocaleString()}` : `block ${c.height.toLocaleString()} of ${c.best.toLocaleString()}`)))),
      el("div", { class: "row" }, el("span"), n.running ? [button("Restart", () => call("node", { what: "restart" })), button("Stop", () => call("node", { what: "stop" }))] : button("Start", () => call("node", { what: "start" }), { kind: "go" }))),
    card("Every setting", el("p", {}, el("a", { href: "lattice/", target: "_blank" }, "Open the node's own dashboard"), ". It asks for this token:"), el("pre", {}, n.token ?? ""), el("p", { class: "soft" }, "Wiping the node there does not touch any backup.")),
    card("Log", el("pre", {}, n.lines.join("\n")))];
  },
  settings() {
    return [card("This box", form([field("Name, as friends see it", { name: "name", value: s.name, maxLength: 60 }), field("Address where friends' boxes reach it (empty: they find each other)", { name: "address", value: s.address, placeholder: "http://mybox.example:8089" })], "Save", (v) => call("name", v), "Saved."),
      el("p", { class: "soft" }, "Boxes connect straight to each other, encrypted, from behind any router. Give an address only to use a VPN or tunnel of your own: publish port 8089 in the Compose file, and make new invitations. Never expose this page, port 8088, to the internet.")),
    card("Alerts", el("p", {}, s.alerts.url ? "On." : "Off: trouble shows only on this page."), s.alerts.error && el("p", { class: "bad" }, `The last alert was not delivered: ${s.alerts.error}. It tries again every minute.`),
      form([el("label", {}, "Send to", el("select", { name: "kind" }, el("option", { value: "ntfy", selected: s.alerts.kind === "ntfy" }, "ntfy, an app for phones"), el("option", { value: "webhook", selected: s.alerts.kind === "webhook" }, "Home Assistant or another webhook"))),
        field("Address (empty: off)", { name: "url", value: s.alerts.url, placeholder: "https://ntfy.sh/a-long-name-nobody-can-guess", spellcheck: false })], "Send a test and save", (v) => call("alerts", v), "Saved."),
      el("p", { class: "soft" }, "Says when a backup is in trouble or solved, and when a friend's box goes quiet. Messages name your apps and friends; anyone who knows an ntfy.sh address can read them.")),
    card("Daily backup", form([field("Hour, 0 to 23", { name: "hour", type: "number", min: 0, max: 23, value: s.backupHour })], "Save", (v) => call("backupHour", v), "Saved."))];
  },
};
const WHAT = { backup: "backing up", check: "checking a copy", practise: "a practice restore", tidy: "deleting old backups", restore: "restoring", drill: "a fire drill" };
const lasted = (ms) => ms < 60_000 ? `${Math.max(1, Math.round(ms / 1000))} seconds` : ms < 5_400_000 ? `${Math.round(ms / 60_000)} minutes` : `${(ms / 3600_000).toFixed(1)} hours`;
/** The first backup waits for this: what it will send, and whether it fits. */
function startCard() {
  if (!shown.weight) { shown.weight = "asked"; call("weigh").then((w) => { shown.weight = w; draw(); }, (e) => { shown.weight = null; say(e.message); }); }
  if (shown.weight === "asked") return card("Ready to start", el("p", {}, "Adding up what there is…"));
  const tight = s.places.filter((p) => p.bytes && p.bytes < shown.weight.bytes), big = Object.entries(shown.weight.apps).sort((a, b) => b[1] - a[1]).slice(0, 3).filter(([, n]) => n);
  return card("Ready to start", el("p", {}, `The first backup sends about ${size(shown.weight.bytes)}. After that, only what changed.`), big.length > 0 && el("p", { class: "soft" }, `Largest: ${big.map(([n, b]) => `${n} ${size(b)}`).join(", ")}. Leave out below what you could get again.`),
    tight.map((p) => el("p", { class: "warn" }, `${p.name} gives you ${size(p.bytes)}, which may not hold it.`)), button("Start", () => call("backUp"), { kind: "go" }), " ", button("Add up again", async () => { shown.weight = null; }));
}
/** Proof that everything comes back, and how long it takes. */
function drillCard() {
  const from = s.places.filter((p) => p.saved);
  return card("Fire drill", el("p", {}, "If this box died today, would everything come back? This gets all of it from a friend with only your paper key, opens the databases, times it, and deletes it again. Nothing you have is changed."),
    from.filter((p) => p.drill).map(({ name, drill: d }) => el("div", {},
      el("h3", { class: d.failed.length ? "bad" : d.gaps.length ? "warn" : "good" }, d.failed.length ? `Failed: not everything came back from ${name}` : d.gaps.length ? `Passed in part: ${name}` : `Passed: everything came back from ${name}`),
      d.apps.length > 0 && el("p", {}, `${size(d.bytes)} in ${lasted(d.ms)}, as it was on ${new Date(d.asOf).toLocaleString()}: ${d.apps.join(", ")}.${d.databases ? ` Databases opened: ${d.databases}.` : ""}`),
      d.failed.map((x) => el("p", { class: "bad" }, x)), d.gaps.map((x) => el("p", { class: "warn" }, x)), el("p", { class: "soft" }, `Done ${ago(d.at)}.`))),
    s.busy?.what === "drill" ? el("div", { class: "row" }, el("span", {}, `Running, began ${ago(s.busy.since)}${s.busy.step ? `. Now ${s.busy.step}` : ""}.`), button("Stop", () => call("stopDrill")))
    : form([el("label", {}, "Get it back from", el("select", { name: "id" }, from.map((p) => el("option", { value: p.id }, p.name)))), field("Your recovery key, from the paper", { name: "key", autocomplete: "off", spellcheck: false, required: true })], "Start the drill", (v) => call("drill", v), "Started."),
    el("p", { class: "soft" }, "It downloads everything, which can take hours. The daily backup waits until it ends."));
}
function keyCard() {
  if (shown.newKey) return card("Write this down on paper", el("p", {}, "If this box is lost, this key opens your backups. Without it they are gone: nobody else has it."), el("pre", { class: "key" }, shown.newKey),
    form([field("Type its last two groups, from the paper", { name: "end", autocomplete: "off", required: true })], "I have it on paper", async (v) => { await call("confirmKey", v); shown.newKey = null; }));
  return card("First, your recovery key", button("Make a key", async () => { shown.newKey = (await call("makeKey")).key; }, { kind: "go" }), el("p", {}), el("h3", {}, "Replacing a lost box?"),
    form([field("The recovery key from paper", { name: "key", autocomplete: "off", required: true })], "Use it", (v) => call("useKey", v), "Now ask your friend for a new invitation, and add it."));
}
const openFolder = async (app, path) => { shown[`in ${app}/${path}`] = (await call("folders", { app, path })).folders; };
/** An app's folders, opened one level at a time. */
function folderList(app, path) {
  const list = shown[`in ${app}/${path}`] ?? [], again = async (f) => { try { await f(); await openFolder(app, path); await draw(); } catch (x) { say(x.message); } };
  if (!list.length) return el("p", { class: "soft" }, "No folders in here.");
  return el("ul", { class: "in" }, list.map((f) => { const key = `in ${app}/${f.path}`; return el("li", {}, el("div", { class: "row" }, check(`${f.path.split("/").pop()} (${size(f.bytes)}${f.partly ? ", in part" : ""})`, "", f.on, (e) => again(() => call("chooseFolder", { app, path: f.path, on: e.target.checked }))),
    f.on && button(shown[key] ? "Close" : "Open", async () => { if (shown[key]) shown[key] = null; else await openFolder(app, f.path); })), f.on && shown[key] && folderList(app, f.path)); }));
}
function placeRow(p) {
  const list = shown[`list${p.id}`];
  return el("li", {}, el("h3", {}, p.name), el("p", { class: "soft" }, `Saved ${ago(p.saved)}. Checked ${ago(p.checked)}. Practice restore ${ago(p.practised)}.`),
    p.damage && el("p", { class: "bad" }, "Damaged. Remove it, and ask for new space."), el("div", { class: "row" }, el("span"),
      button("Check", () => call("check", { id: p.id })), button("Restore…", async () => { shown[`list${p.id}`] = list ? null : (await call("snapshots", { id: p.id })).snapshots; }),
      button("Delete old backups", () => call("tidy", { id: p.id }), { ask: `Keeps 7 daily, 4 weekly and 12 monthly backups. ${p.kind === "disk" ? "" : `${p.name} must allow it first, on their box. `}Go on?` }),
      button("Remove", () => call("removePlace", { id: p.id }), { kind: "danger", ask: "This box stops using it. The copy stays there until they delete it." })),
    list && el("ul", {}, list.length ? list.slice(0, 60).map((x) => el("li", { class: "row" }, el("span", {}, `${x.app === "_box" ? "This box's settings and keys" : x.app}, ${new Date(x.time).toLocaleString()}`), button("Restore", () => call("restore", { id: p.id, snapshot: x.id }), { done: "Restoring into a new folder. Nothing you have is changed." }))) : el("li", {}, "No backups there yet.")));
}
async function draw() {
  s = await call("status"); const page = pages[location.hash.slice(1)] ? location.hash.slice(1) : "backup";
  top_.replaceChildren(el("h1", {}, s.name), el("nav", {}, Object.entries({ backup: "Backup", others: "Friends' backups", power: "Power and mining", hosting: "Hosting", node: "Node", settings: "Settings" }).map(([k, v]) => el("a", { href: `#${k}`, "aria-current": k === page && "page" }, v))));
  main.replaceChildren(...pages[page]().flat().filter(Boolean));
}
async function start() {
  const h = await call("hello"); top_.replaceChildren(el("h1", {}, h.setUp ? h.name : `Set up ${NAME}`));
  main.replaceChildren(card(null, h.setUp ? form([field("Password", { name: "password", type: "password", autocomplete: "current-password", required: true })], "Sign in", (v) => call("login", v))
    : form([field("Setup code, from the container's log", { name: "code", inputMode: "numeric", autocomplete: "off", required: true }), field("A name for this box", { name: "name", value: "My box", required: true }), field("Choose a password, 10 characters or more", { name: "password", type: "password", minLength: 10, autocomplete: "new-password", required: true })], "Set up", (v) => call("setup", { ...v, tz: Intl.DateTimeFormat().resolvedOptions().timeZone }))));
}
addEventListener("hashchange", () => { shown = {}; draw().catch((e) => say(e.message)); });
// Kept fresh, but never under someone's fingers.
setInterval(() => { if (s && !document.hidden && !main.contains(document.activeElement) && !shown.windows?.length) draw().catch(() => {}); }, 10000);
draw().catch(() => start().catch((e) => say(e.message)));
