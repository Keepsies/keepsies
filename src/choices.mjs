// Every number that is somebody's to decide: what it is worth, how long, how sure, how much room. Each has an owner, a
// start and a plain name; the page, the checks and the defaults are all made from this. What is not here is no choice:
// what two boxes must have the same to understand each other, and how a computer or a network works.
const DAY = 1440, DAYS = 1e6, BLOCKS = 1e12, MANY = 1e9; // short of what a computer cannot count
/** name: [start, what it is, least, most, "any" when it need not be whole] */
export const CHOICES = {
  /** What an owner wants of its keepers, and what it gives for that. Between two boxes there are only blocks: 1,440 is about a day. */
  network: {
    ahead: [10 * DAY, "Blocks to pay ahead (1,440 is about a day)", 1, BLOCKS],
    leastAhead: [10 * DAY, "Blocks to pay ahead when there is too little coin for that", 1, BLOCKS],
    payEvery: [7 * DAY, "Blocks between payments to a keeper (each costs a fee)", 1, BLOCKS],
    over: [2, "Most to pay when you set no price: times what is usual", 0.1, MANY, "any"],
    wanted: [25, "Machines to spread each file over", 1, 255],
    stretch: [2.5, "Times its size a backup takes (more: more machines can be lost, and it costs more)", 1, 255, "any"],
    begin: [3, "Keepers it takes before anything is sent", 1, 255],
    margin: [10, "Room to pay for beyond what is needed, in percent", 0, MANY],
    away: [3 * DAY, "Blocks a keeper may be away before it is replaced", 1, BLOCKS],
    tries: [3, "Times a paid keeper is asked to take or sign for something before it is let go", 1, 1000],
    lateDays: [2, "Days it may have been late with a proof and still be hired", 0, DAYS],
    remember: [90 * DAY, "How many blocks back to count those", 0, BLOCKS],
    given: [75, "Part of its time, by the clock, a keeper must have had before silence counts against it, in percent", 0, 100],
    slowest: [3 * DAY, "Blocks it may take to prove it still has a piece", 1, BLOCKS],
    fast: [0, "Keepers that must be quick (enough of them can restore all; the rest can be slow and cheap)", 0, 255],
    quick: [60, "Blocks a quick one may take (60 is about an hour)", 1, BLOCKS],
    kept: [14 * DAY, "Blocks its promises must last: it keeps your pieces for as long after your coin runs out", 1, BLOCKS],
    known: [0, "Tell keepers which machine you are (1: yes, 0: no). What you keep for them then counts against your bill, and they know whose backup it is", 0, 1],
    sample: [100, "Pieces to ask each keeper for at a look", 1, 200], // a keeper answers 200 at once
    proofMost: [20, "Most coin a keeper may ask for a proof on the chain", 1, MANY],
    askFee: [10, "Fee to offer at first for asking on the chain, times the usual", 1, MANY],
    askMost: [640, "Fee to offer at most for it, times the usual", 1, MANY],
    payWait: [15, "Minutes a backup waits for its payment to arrive", 1, MANY],
    low: [21 * DAY, "Blocks the coin in hand should last: with less this machine mines some, and says so when it may not or that does not help", 0, BLOCKS],
    workThreads: [1, "Processor threads that mine coin for your backup while there is too little (0: never)", 0, 255],
  },
  /** What a keeper promises, and how it runs its business. The first three are on its public entry. */
  keeper: {
    answer: [DAY, "Blocks this machine may take to prove it still has a piece (1,440 is about a day)", 1, BLOCKS],
    hold: [14 * DAY, "Blocks each promise lasts: in that time you can be asked for proof, and keep what is here, paid or not", 1, BLOCKS],
    proof: [10, "Coin you ask for a proof on the chain (the one who asks pays it; an answer costs you a fee)", 1, MANY],
    owed: [0, "Coin anyone may owe you before you take nothing more from them", 0, BLOCKS],
    collect: [10, "Coin to collect at a time, from all owners together (each time costs a fee)", 2, BLOCKS],
    every: [7 * DAY, "Blocks between two times you collect", 0, BLOCKS],
    fees: [200, "Coin this keeper holds back for its own fees", 0, BLOCKS],
    lend: [20, "Coin your own wallet gives it to begin with", 0, BLOCKS],
    nameThreads: [1, "Processor threads that work for this machine's name while it shares and has room nobody took (0: never)", 0, 255],
    hurry: [512, "Fee to offer at most for an answer whose time runs out, times the usual", 1, MANY],
    largest: [256, "Largest file to take, in MB (it is read into memory whole)", 64, 2000], // what can be read at once
    proving: [2, "Owners to show pieces to at the same time (more: more memory)", 1, MANY],
    servePart: [25, "Part of the room you share that is for apps' public files, in percent (0: backups only)", 0, 100],
    roots: [4, "Promises to sign for one owner in a day (an owner's machine wants up to 4)", 1, MANY],
  },
  /** What an owner wants of the keepers that serve what it publishes. */
  publish: {
    mirrors: [3, "Keepers for each release", 1, 255],
    paidAhead: [3 * DAY, "Blocks each is paid ahead: all that a bad one can take", 1, BLOCKS],
    slowPart: [25, "Slow is below this part of the fastest one's speed, in percent", 0, 100],
    awayFor: [DAY, "Blocks one may be away or slow before another is hired in its place", 1, BLOCKS],
    backAfter: [7 * DAY, "Blocks until one that was let go may be hired again", 0, BLOCKS],
    lookEvery: [5, "Minutes between two looks at how fast they are", 1, MANY],
  },
  backup: {
    backupHour: [2, "Hour, 0 to 23", 0, 23],
    backupEvery: [1, "Days from one backup to the next", 1, DAYS],
    staleDays: [2, "Say so when a backup is this many days late", 1, DAYS],
    retryHours: [1, "Hours to wait after one that failed", 0, MANY],
    checkDays: [7, "Days from one check of a copy to the next (twice that outside the cheap hours)", 1, DAYS],
    checkParts: [8, "Checks it takes to read all of a disk's copy", 1, 1000],
    recheckHours: [6, "Hours to wait after a check that failed", 0, MANY],
    practiseDays: [30, "Days from one practice restore to the next", 1, DAYS],
    practiseFiles: [3, "Files of each app to restore in it", 1, 5000],
    keepDaily: [7, "Daily backups to keep on a disk when old ones are deleted", 0, DAYS],
    keepWeekly: [4, "Weekly ones", 0, DAYS],
    keepMonthly: [12, "Monthly ones", 0, DAYS],
    leaveFree: [2, "GB of this machine's disk a fire drill leaves free", 0, MANY],
  },
  alerts: {
    tellAfter: [1, "Days to wait with what may pass by itself, such as the network being away", 0, DAYS],
    tellAgain: [7, "Days until it says the same again", 1, DAYS],
  },
  power: { switchHours: [1, "Hours the switch rules after other software set it", 0.1, MANY, "any"] },
};
/** What each of a group starts with. */
export const start = (group) => Object.fromEntries(Object.entries(CHOICES[group]).map(([k, [v]]) => [k, v]));
/** Those of `given` that are in a group, or throws for one that makes no sense. */
export function chosen(group, given) {
  if (!Object.hasOwn(CHOICES, group)) throw new Error("No such settings.");
  const all = Object.entries(CHOICES[group]).filter(([k]) => given[k] !== undefined);
  for (const [k, [, what, least, most, any]] of all) if (!(any ? Number.isFinite(given[k]) : Number.isSafeInteger(given[k])) || given[k] < least || given[k] > most) throw new Error(`${what}: give a ${any ? "" : "whole "}number, at least ${least} and at most ${most.toLocaleString("en")}.`);
  return Object.fromEntries(all.map(([k]) => [k, given[k]]));
}
/** For the page: each group's, with what it is now. */
export const listed = (s) => Object.fromEntries(Object.entries(CHOICES).map(([group, all]) => [group, Object.entries(all).map(([name, [value, label, min, max, step = 1]]) => ({ name, label, min, max, step, value: (group === "keeper" ? s.offer : s)[name] ?? value }))]));
