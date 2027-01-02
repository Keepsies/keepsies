# Delivery: public files for apps

Design, 2026-12-29, payment 2026-12-30. Steps 1 and 2 are written and tested on one machine. The box has both sides since 2026-12-31: Earn, "Serve public files for apps", and Publish. No real keeper serves yet. Backup is in [DESIGN.md](DESIGN.md).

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

Everyone here looks after themselves: a keeper wants the most for its disk and its line, an app the best service for its coin. Two things
are traded, **storage** and **serving**, each counted by itself. Neither pays for the other.

| | What it buys | What it costs | What can be given |
|---|---|---|---|
| **Storage** | The files stay, and are announced | The size, at the keeper's own price | Coin, a sponsor's coin, or storage in return |
| **Serving** | A part of the line while it is busy | Nothing fixed: the part is what is given for this release of all that is given for those now sending | Coin, a sponsor's coin, or service in return |

**In return.** Two keepers that keep or serve for each other have one running count of who owes whom, in coin ([NETWORK.md](NETWORK.md)): each one's
bill at its own keeper's price, block by block. What is even costs nothing and coin pays the rest. So nobody has to agree what a GB is
worth. Backups and public files are both on it. To have one, a box shows which keeper is its own, so it is a choice.

**Service in return.** This is Bitswap's idea with one change. Bitswap counts the bytes a peer sent you; here they go to your visitors, and a keeper can pose as those, so
you measure the speed instead. Each side names what the other's line is worth to its own apps, and that goes on the count.

**A quiet line is anyone's.** Capacity nobody wants earns nothing either way. Files whose room is no longer paid for go at the
next look, and are fetched again if someone pays.

**What was given before does not count.** The keeper has it already, and only what comes next is worth serving for.

**A sponsor** is anyone who wants a release served: a fan, a company, another app. It pays for the room, for serving, or for both, looks at the speed for itself, and needs no leave.

A keeper signs for accounts of its own, so nobody can claim what another gives. Coin is paid a few days ahead. One that stops serving is let go once it was away for as long as the other allows; nothing more goes on the count for it, and it pays coin for its own.

**Who decides what**

| A keeper sets | An app sets |
|---|---|
| Whether it keeps, whether it delivers | How many keepers |
| Its price for a TB a block, and how much room | What it gives a block in all |
| How fast a line it gives (on its node) | The most it pays for a GB; none given is twice the usual |
| How much another may owe, for all or for one; how many that never gave anything it remembers | How many blocks it pays ahead |
| | How slow is slow, how long one may be away, and when it may come back |

Each has a value to begin with, and every one can be changed. What is left in the code is how the trade itself works (a part of the line for a part of
what is given, the budget by speed) and bounds that keep one stranger from filling the memory.

**No keeper claims a speed.** Its list entry has no place for one. The chain counts minutes, and a page needs an answer in less than a second, so a
claim could not be enforced. What can be, in blocks, is how long a keeper may take to show that it has a file (DESIGN.md); here the app looks for itself, and its coin follows.

There is no price for a GB, no allowance and no count of what was sent. Nobody can prove such a count: a keeper can pose as visitors. So pay by
the GB rewards false readers, and a fixed price with an allowance rewards serving as little as
one can. Here nothing is said that anyone has to believe:

- **The keeper sees the coin.** Each app or sponsor has an address of its own at each keeper. What it got runs down by the block at the pace
  it named, whatever is served. When what is given for the room no longer covers it, the keeper's node lets the release go: it is served and announced no more. Time without credit is not charged.
- **The app sees the speed.** It fetches a block now and then, with the same request as a page, and shares out its budget by how fast each
  keeper was, after each one's room. Everyone is paid three days ahead, and those that give nothing are paid nothing more.

| What happens | What comes of it |
|---|---|
| A keeper makes up visitors | Nothing: its pay does not depend on them |
| A keeper is slow, for whatever reason | Its coin goes to faster ones. Under a quarter of the fastest for a day, and another is hired if there is one |
| A keeper takes in too many apps | All get less, and they leave |
| A keeper denies what is kept or served for it | It is paid that much in coin, and by the same count owes it: its own files are no longer paid for |
| A sponsor stops | The release has that much less; when nothing covers the room it is not served, unless the app pays |
| A keeper sends altered files | Let go at once and for good; it keeps what it was paid ahead |
| Someone floods one app | That app gets slow there. Its bill stays, and the others keep their part |
| An app wants more speed | It pays more, or hires more keepers |

A keeper must tell its node how fast its line is (`servingBandwidth`), and a little less than it really is: past that the network shares by connections, not by coin.
A release weighs what is given for serving it, in coin a block, against the other releases: only the ratio counts, so the keeper has nothing to match on its node.
The node serves its own first (the chains it hosts, what its owner keeps there for itself) and releases divide the rest of the line. So paid delivery never holds up the chain,
and an owner's own files come before any customer's. What nobody uses, the others get.
A keeper that is billed by the GB sets the line it can afford.

What this does not settle:

- **A keeper that knows the app's own look** can favour it. The look must come from changing addresses; now it comes from
  the app's own machine.
- **A swap needs both to want each other.** Those already served are hired first, but nobody is let go to make room for a swap.
- **A sponsor cannot bring a release to a new keeper.** The app does, and then a sponsor can pay for it there.
- **No speed is promised.** Others can pay more at a busy hour.
- **An app with one request at a time** may get less than its part when a crowd asks for another. The loader has four at once.

The chain's rules need no change: a keeper's entry is its own to write. It may have `web: { at }`, where it serves public files; boxes that do not know
it pass it by. A block is asked for as from any Lattice node, `/volumes/<block>`. The keeper told its node which blocks are whose, and so whose part of the line it takes. One that two apps share takes from the one that had least for its coin.

## Taking things down

Keepers of public files can see them, and may answer for them in law. So:

- Delivery is its own switch, off by default.
- A keeper can drop any release at any time, and refuse it from then on.
- Each keeper publishes a contact address.
- An app can withdraw a release. Copies that others made are beyond its reach.

## What exists and what is missing

| Part | State |
|---|---|
| Kademlia, announcing pins, holding and serving blocks, fetching them from other nodes | In the node |
| Sharing a full line by weight | Written: one queue in the node for peers and pages alike (`servingBandwidth`, `/serving-shares`), in the node since 7.2.1. With an older node all are served alike |
| Pieces, hashes, fetching and checking over `https` | In the Lattice SDK, from nodes the page names |
| Keeper list, prices, payment, burned coin | In Acorndrop, for backup |
| Looking up any release over `https` | Written: `GET /api/providers/<cid>`, in the node since 7.2.1 |
| Public files on a keeper: hold, drop, and say whose part is what | Written: `src/pinned.mjs`, which asks the node for all of it. In the box: port 8087, behind an `https` address its owner gives |
| Coin, sponsors, the line shared by them, and what is given in return | Written: `src/host.mjs` and `src/count.mjs`, in the box |
| Hiring, paying and checking keepers, for an app | Written: `src/patron.mjs`, and `src/publisher.mjs` around it: the box publishes a folder of one of its apps |
| Loader | Written: `src/web/loader.mjs`. The service worker is missing |
| Making a release | Written: `src/release.mjs`. The box pins it on its own node, and the keepers' nodes get it from there. A folder is read into memory whole |

**The node does the serving.** Until 2026-12-30 a keeper had a file server and a queue of its own, beside a node that already holds,
announces, fetches and serves the same kind of block. Both are gone. What the node lacked was one thing, sharing a full line by weight, and it is
useful to anyone who runs one. Between nodes, the one that downloads has the credit; for public files the app has, and its visitors have none: hence a weight for blocks as well as for peers,
in one queue. Acorndrop only names each release's blocks and what is paid for them (`PUT /serving-shares`). Any other app that serves data can do the same on the same node.

Two details. A node's pins are lost when it is wiped, so at each look the keeper compares, and has the node fetch again what is
missing. And Kademlia returns only nodes with a reachable address, with the web address the node declares: the keeper answers `POST /open` there, and passes everything else to the node.

A node used to answer from memory once it knew one keeper, even one that was gone, and so missed those that announced
later, until that record expired. Fixed in Ivy 3.5: it always asks the network, and the node reuses what it found for 10 seconds.

## Order of work

1. **Prove the path.** Three keepers with nodes of their own and one page in a real browser: publish, find through Kademlia, fetch,
   check. Stop one keeper mid-download, and have one send wrong bytes: the page must still load.
   **Done 2026-12-29**, `test/web.mjs`: in Chrome, over plain `http`, with four nodes that all know each other. Not
   shown yet: a certificate, a search through a large network, and real distances.
2. **Pay.** By coin, by a sponsor or in return, storage and serving apart; a shared line, keepers that cheat, and an app that is flooded.
   **Done 2026-12-30**: `test/traffic.test.mjs` for the rules, `test/web.mjs` with a browser, and `test/chain.mjs` with
   coin on a private chain. Not shown yet: a real line, and many apps on one keeper.
3. **Video.** Seeking in a 1 GB file, in Chrome, Safari and Firefox.
4. **Measure** from several places, next to an ordinary CDN. Only then call it a CDN.

The first real app is our own website.

## Not decided

- **Private files for an app.** They can use the backup path, but it needs an interface for apps.
- **Whether home boxes behind a router can deliver.** WebTransport and WebRTC may allow some of it. After step 4.
