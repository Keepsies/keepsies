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

**A keeper serves best those that are worth most to it.** The visitor never pays. While a keeper's line is busy, each release gets the part of it
that it is given of all that those now sending are given. While it is quiet, anyone has all of it. It can be given three things,
by anyone, and they add up. Together they must cover what the room costs.

| Way | Who | How it is known |
|---|---|---|
| **Coin** | The app | The keeper sees it arrive |
| **Sponsor** | Anyone who wants the release served: a fan, a company, another app | The same, from an account that names the release. The sponsor looks at the speed for itself, and needs no leave |
| **Service in return** | An app whose owner keeps for others too | The keeper's own apps measure how well that one serves them |

Service in return is Bitswap's idea with one change. Bitswap counts the bytes a peer sent you; here they go to your visitors, so you measure the speed instead.
Ana's keeper serves Ben's app and Ben's serves Ana's. Each decides what the other is worth a week and gives as much of its
line for nothing. Coin is paid only for the difference, and two who are worth the same need none. Nothing is paid ahead, so nothing can be run off with: one that stops
serving is given nothing from the next look on. An app hires those it already serves first. Its keeper signs for the account, so nobody can claim another's service.

**Backups count too.** An app whose owner pays the same keeper for backups can say so, with the login of those backups, and gets more of the line for it. They
do not cover the app's room, as they pay for one of their own. The app has to ask, because it tells that keeper that both have one owner.

**What was given before does not count.** The keeper has it already, and only what comes next is worth serving for. We tried a standing that builds up and
fades: at the same pay, one that came new got half of what an old one did, for nothing that the keeper gained.

There is no price for a GB, no allowance and no count of what was sent. Nobody can prove such a count: a keeper can pose as visitors. So pay by
the GB rewards false readers, and a fixed price with an allowance rewards serving as little as
one can. Here nothing is said that anyone has to believe:

- **The keeper sees the coin.** Each app or sponsor has an address of its own at each keeper. What it got runs down by the week at the pace
  it named, whatever is served. When all that is given no longer covers the room, the keeper answers 402 and stops announcing the release; three days later it deletes it.
- **The app sees the speed.** It fetches a block now and then, with the same request as a page, and shares out its week's worth by how fast each
  keeper was, after each one's room. Everyone is paid three days ahead, and those that give nothing are paid nothing more.

| What happens | What comes of it |
|---|---|
| A keeper makes up visitors | Nothing: its pay does not depend on them |
| A keeper is slow, for whatever reason | Its coin goes to faster ones. Under a quarter of the fastest for a day, and another is hired if there is one |
| A keeper takes in too many apps | All get less, and they leave |
| A keeper says it gives more in return than it does | It is paid less coin, and given no more |
| A sponsor stops | The release has that much less; when nothing covers the room it goes, unless the app pays |
| A keeper sends altered files | Let go at once and for good; it keeps what it was paid ahead |
| Someone floods one app | That app gets slow there. Its bill stays, and the others keep their part |
| An app wants more speed | It pays more, or hires more keepers |

A keeper must say how fast its line is, and a little less than it really is: past that the network shares by connections, not by coin.
A keeper that is billed by the GB sets the line it can afford.

What this does not settle:

- **A keeper that knows the app's own look** can favour it. The look must come from changing addresses; now it comes from
  the app's own machine.
- **A swap needs both to want each other.** Those already served are hired first, but nobody is let go to make room for a swap.
- **A sponsor cannot bring a release to a new keeper.** The app does, and then a sponsor can pay for it there.
- **No speed is promised.** Others can pay more at a busy hour.
- **An app with one request at a time** may get less than its part when a crowd asks for another. The loader has four at once.

The chain's rules need no change: a keeper's entry is its own to write. It may have `web: { at }`, where it serves public files; boxes that do not know
it pass it by. A request names its release, `/releases/<release>/<block>`, and so whose part of the line it takes.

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
| Coin, sponsors, service in return, and the line shared by them | Written: `src/host.mjs` and `src/line.mjs`, not yet in the app |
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
2. **Pay.** By coin, by a sponsor or by service in return; a line shared by it, keepers that cheat, and an app that is flooded.
   **Done 2026-12-30**: `test/traffic.test.mjs` for the rules, `test/web.mjs` with a browser, and `test/chain.mjs` with
   coin on a private chain. Not shown yet: a real line, and many apps on one keeper.
3. **Video.** Seeking in a 1 GB file, in Chrome, Safari and Firefox.
4. **Measure** from several places, next to an ordinary CDN. Only then call it a CDN.

The first real app is our own website.

## Not decided

- **Private files for an app.** They can use the backup path, but it needs an interface for apps.
- **Whether home boxes behind a router can deliver.** WebTransport and WebRTC may allow some of it. After step 4.
