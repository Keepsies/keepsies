import { Box } from "./box.mjs";
import { serve } from "./server.mjs";
const env = process.env;
const keepPort = Number(env.KEEP_PORT ?? 8089), webPort = Number(env.WEB_PORT ?? 8087);
process.umask(0o077);
const box = new Box({ data: env.DATA ?? "/data", apps: env.APPS ?? "/apps", volumes: env.VOLUMES ?? "/volumes", disk: env.DISK ?? "/disk", folders: (env.FOLDERS ?? "").split(":").filter(Boolean), browse: env.BROWSE, local: ["127.0.0.1", "::1", "localhost"].includes(env.PAGE_HOST), keepPort, webPort, withNode: env.NODE !== "off" });
const page = serve(box, env.DASHBOARD ? { dashboard: env.DASHBOARD } : {}), keep = box.storage.keeper.listener(), web = box.storage.web();
await box.start();
page.listen(Number(env.PORT ?? 8088), env.PAGE_HOST); keep.listen(keepPort); web.listen(webPort);
let stopping = false;
for (const signal of ["SIGTERM", "SIGINT"]) process.on(signal, async () => {
  if (stopping) return; stopping = true;
  for (const s of [page, keep, web]) { s.close(); s.closeAllConnections(); }
  await box.stop(); process.exit(0);
});
