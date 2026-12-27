import { Box } from "./box.mjs";
import { serve } from "./server.mjs";
const env = process.env;
const keepPort = Number(env.KEEP_PORT ?? 8089);
process.umask(0o077);
const box = new Box({ data: env.DATA ?? "/data", apps: env.APPS ?? "/apps", volumes: env.VOLUMES ?? "/volumes", disk: env.DISK ?? "/disk", keepPort, withNode: env.NODE !== "off" });
const page = serve(box, env.DASHBOARD ? { dashboard: env.DASHBOARD } : {}), keep = box.storage.keeper.listener();
await box.start();
page.listen(Number(env.PORT ?? 8088)); keep.listen(keepPort);
let stopping = false;
for (const signal of ["SIGTERM", "SIGINT"]) process.on(signal, async () => {
  if (stopping) return; stopping = true;
  page.close(); keep.close(); page.closeAllConnections(); keep.closeAllConnections();
  await box.stop(); process.exit(0);
});
