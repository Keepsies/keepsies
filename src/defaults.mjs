/** What a new box starts with. */
export const SETTINGS = {
  boxName: "My box", address: "", login: null, recoveryKey: null, keyConfirmed: false,
  backupHour: 2, skipApps: [], places: [], people: [],
  power: { windows: [], always: false, flip: null, switchToken: null },
  mining: { on: false, address: "", threads: 1, gpu: false },
  hosting: { on: false, price: 1000 },
};
export const STATE = { places: {}, problems: {}, tried: 0 };
