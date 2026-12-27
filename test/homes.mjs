// Three machines that meet only over the internet: Ann backs up to Bob, her
// machine is gone, and a new one gets it all back. Run by homes.yml, one part a
// step: node test/homes.mjs <part>. Everything in it is made for the test.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
const { IMAGE, VAULTWARDEN } = process.env, part = process.argv[2], password = "a test between homes";
const sh = (c) => execFileSync("sh", ["-c", c], { encoding: "utf8", maxBuffer: 1e9 }).trim(), wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (what, f, s = 120) => { let last; for (const end = Date.now() + s * 1000; Date.now() < end; await wait(1000)) { try { const v = await f(); if (v) return v; } catch (e) { last = e; } } throw new Error(`timed out: ${what}: ${last?.message ?? ""}`); };
let cookie = "";
const call = async (path, args = {}) => { const r = await fetch(`http://127.0.0.1:8088/api/${path}`, { method: "POST", headers: { "content-type": "application/json", cookie }, body: JSON.stringify(args) }); cookie = r.headers.get("set-cookie")?.split(";")[0] ?? cookie; const v = await r.json(); if (!r.ok) throw new Error(`${path}: ${v.error}`); return v; };
const settled = (s = 900) => until("the job", async () => { const x = await call("status"); return !x.busy && x; }, s);
const did = async (what, f) => { const t = Date.now(), v = await f(); console.log(`${what}: ${((Date.now() - t) / 1000).toFixed(1)} s`); return v; };
async function box(name) {
  sh(`mkdir -p apps data && docker run -d --name keepsies -p 8088:8088 -v "$PWD/data:/data" -v "$PWD/apps:/apps:ro" ${IMAGE}`);
  const code = await until("setup code", () => /Setup code: (\d+)/.exec(sh("docker logs keepsies 2>&1"))?.[1]);
  await until("the page", () => call("hello")); await call("setup", { code, password, name, tz: "America/Chicago" });
}
const connect = async () => { const r = await did("connected", () => call("addPlace", { invitation: readFileSync("in/invitation", "utf8") })); assert.equal(r.problem, ""); return (await call("status")).places[0].id; };
/** How the bytes travel while `f` runs: UDP is straight from box to box, TCP to 443 is through a relay. */
async function watched(f) {
  sh("sudo sh -c 'timeout 600 tcpdump -i any -nn -q -s 96 \"greater 900 and (udp or tcp port 443)\" > wire.txt 2>/dev/null &'"); await wait(1000);
  await f(); sh("sudo pkill tcpdump || true"); const n = { udp: 0, tcp: 0 }; for (const l of readFileSync("wire.txt", "utf8").split("\n")) { if (/UDP/.test(l)) n.udp++; else if (/tcp/i.test(l)) n.tcp++; }
  console.log(`large packets: ${n.udp} straight (UDP), ${n.tcp} by relay or web (TCP 443)`);
}
const vault = (dir) => sh(`docker run -d --name vault -p 8099:80 -e I_REALLY_WANT_VOLATILE_STORAGE=false -v "${dir}:/data" ${VAULTWARDEN}`);
const user = { email: "ann@example.test", hash: createHash("sha256").update("throwaway").digest("base64") };
const signIn = () => fetch("http://127.0.0.1:8099/identity/connect/token", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", "bitwarden-client-version": "2026.10.2" }, body: new URLSearchParams({ grant_type: "password", username: user.email, password: user.hash, scope: "api offline_access", client_id: "web", deviceType: "9", deviceIdentifier: "0b2f3c1e-3f53-4c43-9a86-1f0b1f3c2d11", deviceName: "test" }) });
const photos = (dir) => sh(`sudo sh -c 'cd "${dir}" && find . -type f | LC_ALL=C sort | xargs sha256sum | sha256sum'`);

const parts = {
  async keeper() { await box("Bob"); const { invitation } = await until("the door", () => call("invite", { name: "Ann", gigabytes: 5 })); writeFileSync("invitation", invitation); },
  async renew() { await call("login", { password }); const [p] = (await call("status")).people; assert.ok(p.used > 4e8, `Bob holds ${p.used} bytes`); writeFileSync("invitation", (await call("renew", { id: p.id })).invitation); },
  async owner() {
    sh("mkdir -p apps/passwords apps/photos data && for i in $(seq 100); do head -c 5000000 /dev/urandom > apps/photos/$i.jpg; done");
    vault(`${process.cwd()}/apps/passwords`); await until("Vaultwarden", async () => (await fetch("http://127.0.0.1:8099/alive")).ok);
    const post = (path, body) => fetch(`http://127.0.0.1:8099/identity/accounts/register/${path}`, { method: "POST", headers: { "content-type": "application/json", accept: "application/json" }, body: JSON.stringify(body) });
    const b64 = (n) => Buffer.alloc(n, 7).toString("base64"), secret = `2.${b64(16)}|${b64(64)}|${b64(32)}`; // of the right shape; the server cannot read them anyway
    const emailVerificationToken = await (await post("send-verification-email", { email: user.email, name: "Ann" })).json();
    const r = await post("finish", { email: user.email, emailVerificationToken, masterPasswordHash: user.hash, userSymmetricKey: secret, kdf: 0, kdfIterations: 600000, userAsymmetricKeys: { publicKey: b64(294), encryptedPrivateKey: secret } });
    assert.ok(r.ok, `register: ${r.status} ${await r.text()}`); assert.equal((await signIn()).status, 200);
    await box("Ann"); const { key } = await call("makeKey"); await call("confirmKey", { end: key.slice(-9) }); const id = await connect();
    let s; await watched(() => did("first backup, 500 MB", async () => { await call("backUp"); s = await settled(); })); assert.ok(s.places[0].saved, JSON.stringify(s.places)); assert.deepEqual(s.safety.reasons, []);
    await did("weekly check", async () => { await call("check", { id }); s = await settled(); }); assert.equal(s.safety.level, "one");
    await call("drill", { id, key }); s = await settled(); const d = s.places[0].drill; assert.ok(d, s.last.error); assert.deepEqual([d.failed, d.gaps], [[], []]);
    console.log(`fire drill: ${(d.bytes / 1e6).toFixed(0)} MB in ${(d.ms / 1000).toFixed(1)} s, ${d.databases} databases opened`);
    sh("docker stop vault"); writeFileSync("lost.json", JSON.stringify({ key, photos: photos("apps/photos") }));
  },
  async replacement() {
    const lost = JSON.parse(readFileSync("lost/lost.json", "utf8")); await box("Ann again"); await call("useKey", { key: lost.key }); const id = await connect(), at = {};
    await did("everything restored", async () => { for (const x of (await call("snapshots", { id })).snapshots) if (x.app !== "_box" && !at[x.app]) { await call("restore", { id, snapshot: x.id }); const s = await settled(); assert.equal(s.last.ok, true, s.last.error); at[x.app] = `${process.cwd()}/data/restore/${s.last.result.name}`; } });
    assert.equal(photos(at.photos), lost.photos); console.log("every photo is the same");
    vault(at.passwords); await until("Vaultwarden", async () => (await fetch("http://127.0.0.1:8099/alive")).ok); assert.equal((await signIn()).status, 200); console.log("Vaultwarden runs on the restored data, and the old account signs in");
  },
};
try { await parts[part](); } catch (e) { for (const c of ["keepsies", "vault"]) try { console.error(sh(`docker logs --tail 40 ${c} 2>&1`)); } catch {} throw e; }
