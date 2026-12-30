import { WANTS } from "./network.mjs";
import { ANSWER, GRACE, HOLD } from "./shelf.mjs";
/** What a new box starts with. */
export const SETTINGS = {
  boxName: "My box", address: "", login: null, recoveryKey: null, keyConfirmed: false,
  backupHour: 2, tz: "", started: false, doorSecret: null, skipApps: [], skipFolders: {}, alerts: { kind: "ntfy", url: "" }, places: [], ...WANTS,
  offer: { on: false, bytes: 200e9, price: 10, answer: ANSWER, hold: HOLD, grace: GRACE },
  power: { windows: [], always: false, flip: null, switchToken: null },
  mining: { on: false, address: "", threads: 1, gpu: false },
  hosting: { state: "off", price: 1000, url: "" }, nodeToken: null,
};
export const STATE = { places: {}, problems: {}, tried: 0, weight: 0, alerts: {}, alertError: null };
