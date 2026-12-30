# Delivery: public files for apps

Design, 2026-12-29. Step 1 is written and tested on one machine; nothing of it is in the app yet. Backup is in [DESIGN.md](DESIGN.md).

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

The app pays, never the visitor. A keeper lists two prices: a GB kept for a week, as now, and a GB served.

- **Paid ahead, in small amounts.** The keeper counts what it serves against the credit, and stops at zero.
- **The app checks the count.** Its loader reports what came from whom. If a keeper claims much more, the app
  stops paying it. The most it can lose is what it had paid ahead.
- **No proof of traffic.** A keeper can pose as visitors, and visitors can lie. No signature from an anonymous reader
  settles that, so we bound the loss.
- **Anyone can run up traffic**, as with any CDN billed by the GB. The credit is the cap.

The chain's rules need no change: a keeper's entry is its own to write.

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
| Looking up any release over `https` | Written: `GET /api/providers/<cid>`, on a node branch, not released |
| Public files on a keeper: hold, serve without a password, drop | Written: `src/delivery.mjs`, not yet in the app. Counting is missing |
| Loader | Written: `src/web/loader.mjs`. The service worker is missing |
| Making a release | Written: `src/release.mjs`. Sending it to keepers is missing |

Two details for the build. A node's pins are lost when it is wiped, so the keeper keeps the files itself and pins the index
again at each start. And Kademlia returns only nodes with a reachable address, with the web address the node
declares: the keeper's files must answer on that same host.

To check before a release: a node that has found one keeper answers from memory until that record expires, about 20 minutes, so it may
miss keepers that announced later. Read in Ivy's `discoverProviders`, not yet tested.

## Order of work

1. **Prove the path.** Three keepers with nodes of their own and one page in a real browser: publish, find through Kademlia, fetch,
   check. Stop one keeper mid-download, and have one send wrong bytes: the page must still load.
   **Done 2026-12-29**, `test/web.mjs`: in Chrome, over plain `http`, with four nodes that all know each other. Not
   shown yet: a certificate, a search through a large network, and real distances.
2. **Pay.** The price for traffic, the count, the stop at zero, and a keeper that lies about its count.
3. **Video.** Seeking in a 1 GB file, in Chrome, Safari and Firefox.
4. **Measure** from several places, next to an ordinary CDN. Only then call it a CDN.

The first real app is our own website.

## Not decided

- **Private files for an app.** They can use the backup path, but it needs an interface for apps.
- **Whether home boxes behind a router can deliver.** WebTransport and WebRTC may allow some of it. After step 4.
