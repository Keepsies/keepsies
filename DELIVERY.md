# Delivery: public files for apps

Design, 2026-12-29, payment 2026-12-30. Steps 1 and 2 are written and tested on one machine; nothing of it is in the app yet. Backup is in [DESIGN.md](DESIGN.md).

**An app pays keepers to hold its public files and serve them. A visitor's browser finds
those keepers through Lattice's Kademlia, takes each piece from the fastest, and checks it.**

## How it works

1. **Publish.** The app's files become Lattice files: pieces of up to 1 MiB, each named by its hash.
   One index lists every path and its file. The index's hash is the *release*.
2. **Hire.** The app picks keepers that deliver, at least three, and each fetches the whole release.
3. **Announce.** Each keeper pins the index on its own node. The node already announces its pins in Kademlia.
4. **Find.** A reader asks for the release and gets the keepers that hold it.
5. **Fetch.** The reader tries a few keepers, stays with the fastest, and moves on when one fails.
6. **Check.** Every piece must match its hash, so a keeper cannot alter a file.

## Decisions

| Question | Decision | Why |
|---|---|---|
| Whole copies or Reed-Solomon parts? | Whole copies | One keeper can answer alone. Three copies store 3 times the size; 10 of 25 stores 2.5. The app keeps its originals. |
| What is announced? | The release, not each file | A node accepts 1,024 records from one peer. |
| Who looks it up? | A small loader asks any node over HTTPS | The Kademlia client for browsers is 3 MB compressed: too much for each visitor. A native app can use it directly. |
| What if that node lies? | It can hide keepers, not change files | The loader knows several nodes and asks another. |
| How does a file get its new version? | The app's page names the release | No name system at first. A signed record on the chain can come later. |
| Video and seeking? | A service worker turns a range into pieces | Keepers need no range support. |
| Which keeper is near? | The one that answers fastest | No map, no location database. |

## Which boxes can deliver

A page on `https` can only fetch from an address with a certificate. So a keeper that delivers needs a
public `https` address: a domain with an open port, a rented server, or a tunnel. A box with none goes on keeping
backups. dumbpipe, which links boxes for backup, does not work from a web page.

A tunnel has its owner's terms. Cloudflare may limit video and large files on its CDN without a paid service;
whether that covers its tunnels we have not settled.

Speed is the other limit. A 40 Mbit/s upload serves eight 5 Mbit/s videos at once, and 1 TB takes it 2.3 days.
Home boxes suit small sites; busy ones need keepers in data centres.

## Pay

The app pays, never the visitor. A keeper's list entry may have `web: { at, price }`: where it serves public files, and the coin
for a GB served. Room costs what it does for backups, by the GB a week, for all the app asked for.

- **Paid ahead, in small amounts.** Each app has an address of its own at each keeper, and what that got is its credit. A block
  goes out only when there is credit for all of it. At zero the keeper answers 402 and stops announcing the release; three days later
  it deletes it.
- **A request names its release**, `/releases/<release>/<block>`, so the app that is charged is the one whose page asked.
- **The app checks the count.** The loader tells the app how much came from whom. The app lets go a keeper that claims more than
  1.25 times that, once the difference is worth half of what it is paid ahead.
- **Bots do not make liars.** Some traffic is never reported, on every keeper alike. With three or more to compare, the middle one says
  how much is usual.
- **No reports, no more pay.** When no page reports anything, nobody is let go, and a keeper that claims more than
  the half is not paid again.

What a dishonest keeper can take, since no signature from an anonymous reader settles who read what:

| It | It gets |
|---|---|
| claims far too much | what it was paid ahead, once |
| claims a little too much, always | a quarter on top of what it really served, and half of what is paid ahead |
| poses as readers, and reports them | the most the app pays one keeper in a week, each week |
| sends altered files | the same as one that claims too much: pages report only what was right |

The app sets all four numbers: 10 coin ahead, 100 a week, 1.25, and 3 keepers to begin with. What is paid ahead must last
from one round to the next, so a busy site needs more of it. **Anyone can run up traffic**, as with any CDN billed by the GB; the week's
limit is the cap.

The chain's rules need no change: a keeper's entry is its own to write, and boxes that do not know `web` pass it by.

## Taking things down

Keepers of public files can see them, and may answer for them in law. So:

- Delivery is its own switch, off by default.
- A keeper can drop any release at any time, and refuse it from then on.
- Each keeper publishes a contact address.
- An app can withdraw a release. Copies that others made are beyond its reach.

## What exists and what is missing

| Part | State |
|---|---|
| Kademlia, and announcing pins | In the node |
| Pieces, hashes, fetching and checking over `https` | In the Lattice SDK, from nodes the page names |
| Keeper list, prices, payment, burned coin | In Keepsies, for backup |
| Looking up any release over `https` | Written: `GET /api/providers/<cid>`, on a node branch, with a fix in Ivy; neither is released |
| Public files on a keeper: hold, serve without a password, drop | Written: `src/delivery.mjs`, not yet in the app |
| Credit, the count, stopping at zero | Written: `src/host.mjs`, not yet in the app |
| Hiring, paying and checking keepers, for an app | Written: `src/patron.mjs`. There is no program around it yet |
| Loader | Written: `src/web/loader.mjs`. The service worker is missing |
| Making a release | Written: `src/release.mjs`. Sending it to keepers is missing |

Two details for the build. A node's pins are lost when it is wiped, so the keeper keeps the files itself and pins the index
again at each start. And Kademlia returns only nodes with a reachable address, with the web address the node
declares: the keeper's files must answer on that same host.

A node used to answer from memory once it knew one keeper, even one that was gone, and so missed those that announced
later, until that record expired. Fixed in Ivy, on a branch: it always asks the network, and the node reuses what it found for 10 seconds.

## Order of work

1. **Prove the path.** Three keepers with nodes of their own and one page in a real browser: publish, find through Kademlia, fetch,
   check. Stop one keeper mid-download, and have one send wrong bytes: the page must still load.
   **Done 2026-12-29**, `test/web.mjs`: in Chrome, over plain `http`, with four nodes that all know each other. Not
   shown yet: a certificate, a search through a large network, and real distances.
2. **Pay.** The price for traffic, the count, the stop at zero, and a keeper that lies about its count.
   **Done 2026-12-30**: `test/traffic.test.mjs` for the rules, `test/web.mjs` with a browser's own reports, and
   `test/chain.mjs` with coin on a private chain. Not shown yet: real visitors, and whether 1.25 is right for them.
3. **Video.** Seeking in a 1 GB file, in Chrome, Safari and Firefox.
4. **Measure** from several places, next to an ordinary CDN. Only then call it a CDN.

The first real app is our own website.

## Not decided

- **Private files for an app.** They can use the backup path, but it needs an interface for apps.
- **Whether home boxes behind a router can deliver.** WebTransport and WebRTC may allow some of it. After step 4.
