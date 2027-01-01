import { start } from "./choices.mjs";
/** What a new box starts with. */
export const SETTINGS = {
  boxName: "My box", address: "", login: null, recoveryKey: null, keyConfirmed: false,
  tz: "", started: false, doorSecret: null, skipApps: [], skipFolders: {}, alerts: { kind: "ntfy", url: "" }, places: [], maxRate: null, ...start("network"), ...start("publish"), ...start("backup"), ...start("alerts"), ...start("power"), ...start("box"),
  offer: { on: false, bytes: 200e9, rate: 1, limits: {}, web: { on: false, bytes: 0, at: "" }, work: { at: "" }, ...start("keeper") },
  power: { windows: [], always: false, flip: null, switchToken: null },
  mining: { on: false, address: "", threads: 1, gpu: false },
  hosting: { state: "off", price: 1000, url: "" }, nodeToken: null,
};
export const STATE = { places: {}, problems: {}, tried: 0, weight: 0, alerts: {}, alertError: null };
