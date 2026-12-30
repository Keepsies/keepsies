import http from "node:http";
/** Passes a request on to a loopback port. */
export function proxy(req, res, port, path, headers = req.headers) {
  const out = http.request({ host: "127.0.0.1", port, path, method: req.method, headers }, (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
  out.on("error", () => { if (res.headersSent) res.destroy(); else res.writeHead(502).end(); });
  res.on("close", () => out.destroy());
  req.pipe(out);
}
