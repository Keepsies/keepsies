import http from "node:http";
/** Passes a request on to a loopback port. */
export function proxy(req, res, port, path, headers = req.headers) {
  const out = http.request({ host: "127.0.0.1", port, path, method: req.method, headers }, (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
  out.on("error", () => { if (res.headersSent) res.destroy(); else res.writeHead(502).end(); });
  res.on("close", () => out.destroy());
  req.pipe(out);
}
/** Passes a request on to another address. */
export function pass(req, res, url, headers, timeout = 20_000) {
  const out = http.request(url, { method: req.method, headers, timeout }, (r) => { res.writeHead(r.statusCode, r.headers); r.on("close", () => { if (!r.complete) res.destroy(); }).pipe(res); });
  out.on("timeout", () => out.destroy()).on("error", () => { if (res.headersSent) res.destroy(); else res.writeHead(502, { "content-type": "application/json" }).end(JSON.stringify({ error: "That machine does not answer. Is it on?" })); });
  res.on("close", () => out.destroy());
  req.pipe(out);
}
