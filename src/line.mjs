// One line out, shared by those who pay for it. While there is more to send than the line takes, each app
// gets the part of it that it pays of all that those now sending pay. What some do not use, the others get. A turn is for one app, not
// one reader: many readers, or many false ones, make no app's part larger.
const SLACK = 20; // ms a late timer may catch up

export class Line {
  /** rate(): bytes a second the line takes. weight(id): what an app pays. queue(): turns it may wait for; more are refused, and a reader goes to another keeper. */
  constructor({ rate, weight, queue = () => 256, now = () => performance.now() }) { Object.assign(this, { rate, weight, queue, now, waiting: new Map(), mark: new Map(), at: 0, free: 0 }); }
  /** Waits until `bytes` of this app may go. False when too many wait already, or its reader is gone. */
  turn(id, bytes, gone = () => false) {
    let line = this.waiting.get(id); if (!line) { this.waiting.set(id, line = []); this.mark.set(id, Math.max(this.at, this.mark.get(id) ?? 0)); } // time not used is not saved up
    if (line.length >= this.queue()) return Promise.resolve(false);
    return new Promise((go) => { line.push({ bytes, gone, go }); this.#run(); });
  }
  #run() {
    if (this.timer) return;
    while (this.waiting.size) {
      const now = this.now(), wait = this.free - now; if (wait > 0) { this.timer = setTimeout(() => { this.timer = null; this.#run(); }, wait); return; }
      // Whoever has had the least for what it pays goes next.
      let id; for (const x of this.waiting.keys()) if (id === undefined || this.mark.get(x) < this.mark.get(id)) id = x;
      const line = this.waiting.get(id), { bytes, gone, go } = line.shift(); if (!line.length) this.waiting.delete(id);
      if (gone()) { go(false); continue; }
      this.at = this.mark.get(id); this.mark.set(id, this.at + bytes / this.weight(id)); this.free = Math.max(this.free, now - SLACK) + (bytes / this.rate()) * 1000; go(true);
    }
    // With nobody waiting, those that are behind the rest or even with it need no mark.
    for (const [id, m] of this.mark) if (m <= this.at) this.mark.delete(id);
  }
}
