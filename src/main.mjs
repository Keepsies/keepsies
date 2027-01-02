import { Box } from "./box.mjs";
import { serve } from "./server.mjs";
const env = process.env;
const keepPort = Number(env.KEEP_PORT ?? 8089), webPort = Number(env.WEB_PORT ?? 8087);
process.umask(0o077);
const local = ["127.0.0.1", "::1", "localhost"].includes(env.PAGE_HOST);
const box = new Box({ data: env.DATA ?? "/data", apps: env.APPS ?? "/apps", volumes: env.VOLUMES ?? "/volumes", disk: env.DISK ?? "/disk", folders: (env.FOLDERS ?? "").split(":").filter(Boolean), browse: env.BROWSE, chooser: local && env.BROWSE && process.platform === "darwin" ? (prompt) => ["osascript", "-e", "activate", "-e", `POSIX path of (choose folder with prompt ${JSON.stringify(prompt)} default location (POSIX file ${JSON.stringify(env.BROWSE)}))`] : null, local, keepPort, webPort, withNode: env.NODE !== "off" });
const page = serve(box, env.DASHBOARD ? { dashboard: env.DASHBOARD } : {}), keep = box.storage.keeper.listener(), web = box.storage.web();
// Before anything is started: whoever stops this while it starts is heard too.
let stopping = false;
for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"]) process.on(signal, async () => {
  if (stopping) return; stopping = true;
  for (const s of [page, keep, web]) { s.close(); s.closeAllConnections(); }
  await box.stop(); process.exit(0);
});
await box.start();
if (!stopping) { page.listen(Number(env.PORT ?? 8088), env.PAGE_HOST); keep.listen(keepPort); web.listen(webPort); }
