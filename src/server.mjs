// The page, its API, and the node's own dashboard behind the same sign-in.
import { createHash } from "node:crypto";
import { createReadStream, existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import http from "node:http";
import { dirname, extname, join, normalize } from "node:path";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";
import { NAME } from "./product.mjs";
import { NODE_PORT } from "./node.mjs";
import { pass, proxy } from "./proxy.mjs";
import { same } from "./box.mjs";
import { zipped } from "./zip.mjs";

const UI = join(dirname(fileURLToPath(import.meta.url)), "ui");
/** Which page this is, so that one left open over an update can tell that there is another. */
const PAGE = readdirSync(UI).filter((x) => statSync(join(UI, x)).isFile()).sort().reduce((h, x) => h.update(x).update(readFileSync(join(UI, x))), createHash("sha256")).digest("hex").slice(0, 16);
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".json": "application/json" };
const SAFE = { "content-security-policy": "default-src 'self'; img-src 'self' data:; frame-ancestors 'none'; form-action 'self'", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer", "cache-control": "no-store" };

/** What reads through backups, which can take minutes on a slow line. */
const SLOW = new Set(["/api/seek", "/api/look", "/api/versions"]);
async function body(req) {
  if (!/^application\/json\b/.test(req.headers["content-type"] ?? "")) throw Object.assign(new Error("send JSON"), { status: 415 });
  let text = ""; for await (const d of req) { text += d; if (text.length > 65536) throw Object.assign(new Error("too long"), { status: 413 }); }
  const value = JSON.parse(text || "{}"); if (!value || typeof value !== "object") throw new Error("send an object"); return value;
}
/**
 * The page. With `home`, the same page as the person's other machines are let in to: every request must show
 * what only a holder of the key can make, and nothing else is asked.
 */
export function serve(box, { dashboard = "/usr/share/acorndrop-dashboard", home = false } = {}) {
  const send = (res, status, value, headers = {}) => res.writeHead(status, { ...SAFE, "content-type": "application/json", ...headers }).end(JSON.stringify(value ?? {}));
  const file = (res, root, path) => {
    const name = normalize(path === "" ? "index.html" : path), full = join(root, name);
    if (name.startsWith("..") || !TYPES[extname(name)] || !existsSync(full)) return send(res, 404, { error: "not here" });
    res.writeHead(200, { ...SAFE, "content-type": TYPES[extname(name)] }).end(readFileSync(full, "utf8").replaceAll("{{NAME}}", NAME));
  };
  return http.createServer(async (req, res) => {
    try {
      if (home && !same(req.headers.authorization ?? "", `Bearer ${box.machines.token}`)) return send(res, 401, { error: "not one of this person's machines" });
      const path = decodeURIComponent(new URL(req.url, "http://x").pathname), own = home || ((!req.headers.origin || URL.parse(req.headers.origin)?.host === req.headers.host)
        // A box open to its own machine answers only to that machine's own name: another site's name pointed here is not it.
        && (!box.local || /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/.test(req.headers.host ?? "")));
      if (path === "/api/power/switch" && req.method === "POST") {
        if (!same(req.headers.authorization ?? "", `Bearer ${box.settings.value.power.switchToken}`)) return send(res, 401, { error: "give the switch's token" });
        return send(res, 200, box.flip((await body(req)).on));
      }
      const session = /(?:^|;\s*)box=([\w-]+)/.exec(req.headers.cookie ?? "")?.[1], signedIn = home || box.signedIn(session);
      if (path.startsWith("/api/")) {
        if (req.method !== "POST") return send(res, 405, { error: "POST" });
        if (!own) return send(res, 403, { error: "another site's page asked" });
        const name = path.slice(5), open = Object.hasOwn(box.open, name) && box.open[name], call = open || (Object.hasOwn(box.api, name) && box.api[name]);
        if (!call) return send(res, 404, { error: "no such call" });
        if (!open && !signedIn) return send(res, 401, { error: "sign in" });
        const { session: made, ...answer } = (await call(await body(req))) ?? {}; if (name === "status") answer.page = PAGE;
        return send(res, 200, answer, made ? { "set-cookie": `box=${made}; HttpOnly; SameSite=Strict; Path=/; Max-Age=34560000` } : {});
      }
      // Another of the person's machines, as if its page were this one's.
      const other = !home && /^\/m\/(\d{1,3})(\/.*)$/.exec(path);
      if (other) {
        if (!signedIn || !own) return send(res, 401, { error: "sign in" });
        if (!(Number(other[1]) in box.machines.list())) return send(res, 404, { error: "no such machine" });
        const { origin, cookie, host, ...headers } = req.headers;
        return pass(req, res, `${await box.machines.reach(Number(other[1]), box.machines.key)}${other[2]}`, { ...headers, authorization: `Bearer ${box.machines.token}` }, SLOW.has(other[2]) || other[2].startsWith("/back/") ? 600_000 : undefined);
      }
      // What was got back: a file once, for it is gone from here when it was sent whole; a folder as one zip.
      if (path.startsWith("/back/")) {
        if (!signedIn || !own) return send(res, 401, { error: "sign in" });
        const given = req.method === "GET" && await box.back.give(path.slice(6), async (f) => {
          const zip = f.folder && await zipped(f.path, f.name), name = zip ? `${f.name}.zip` : f.name;
          res.writeHead(200, { ...SAFE, "content-type": zip ? "application/zip" : "application/octet-stream", "content-length": zip ? zip.length : statSync(f.path).size, "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}` });
          await pipeline(zip ? zip.stream() : createReadStream(f.path), res);
        });
        return given || send(res, 404, { error: "That is not waiting here any more. Get it back again." });
      }
      if (path.startsWith("/node/")) {
        if (!signedIn || !own) return send(res, 401, { error: "sign in" });
        // The node refuses a browser page it does not list; this one is served from here.
        const { origin, cookie, ...headers } = req.headers;
        return proxy(req, res, NODE_PORT, req.url.slice(5), headers);
      }
      if (path === "/lattice/nodes.json") return send(res, 200, [{ name: box.settings.value.boxName, url: "/node", tokenHint: "The token is under Settings, Node." }]);
      if (path.startsWith("/lattice/")) return file(res, dashboard, path.slice(9));
      return file(res, UI, path.slice(1));
    } catch (e) { if (!res.headersSent) send(res, e.status ?? 400, { error: e.message }); else res.destroy(); }
  });
}
