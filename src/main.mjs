import { Box } from "./box.mjs";
import { serve } from "./server.mjs";
const env = process.env;
const keepPort = Number(env.KEEP_PORT ?? 8089), webPort = Number(env.WEB_PORT ?? 8087);
process.umask(0o077);
const local = ["127.0.0.1", "::1", "localhost"].includes(env.PAGE_HOST);
/** Trouble, in a window of the Mac's own: it needs no permission, and stays until it is answered. What it says is passed beside the script, never in it. */
const window = (title, text, days) => ["osascript", "-e", "on run argv", "-e", 'if button returned of (display dialog (item 3 of argv) with title (item 2 of argv) buttons {item 4 of argv, "Open Acorndrop"} with icon caution) is "Open Acorndrop" then open location (item 1 of argv)', "-e", "end run", `http://127.0.0.1:${env.PORT ?? 8088}/`, title, text, `Remind me in ${days} day${days === 1 ? "" : "s"}`];
const box = new Box({ data: env.DATA ?? "/data", apps: env.APPS ?? "/apps", volumes: env.VOLUMES ?? "/volumes", disk: env.DISK ?? "/disk", folders: (env.FOLDERS ?? "").split(":").filter(Boolean), browse: env.BROWSE, chooser: local && env.BROWSE && process.platform === "darwin" ? (prompt) => ["osascript", "-e", "activate", "-e", `POSIX path of (choose folder with prompt ${JSON.stringify(prompt)} default location (POSIX file ${JSON.stringify(env.BROWSE)}))`] : null, screen: local && process.platform === "darwin" ? window : null, local, keepPort, webPort, withNode: env.NODE !== "off" });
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
