# Keepsies: product design

2026-12-26. Its own product, which uses Lattice and is not named
after it. Keepsies: what children say of a thing that is yours to keep. Steps 0 to 3 are written; the README says what is tested.

## The product

**Your backups live in other people's homes, and theirs live in yours.** The
same box runs a Lattice node, hosts apps through Hearth, and mines when power
is cheap.

Backup leads because people need it already. Hosting and mining give a machine
that is on anyway something to do, and are off until the owner turns them on.

## Who it is for

The [2025 selfh.st survey](https://selfh.st/survey/2025-results/) (4,081
self-hosters; its readers, not everyone with a homelab):

| Finding | What it decides |
|---|---|
| 34% keep their data in one place. 75% back up on site, 51% to a cloud, 25% off site. | An off-site copy without a cloud bill is the gap. |
| Reasons: hobby 95%, privacy 86%, cost 64%. | A host must never be able to read what it keeps. |
| 96% use containers, 92% of those Docker. Half use no management UI. | Ship one Compose file. |
| 63% run home automation; Home Assistant is the favourite app. | Take power prices and solar from it; build no price feeds. |
| 71% use a VPN, 67% a reverse proxy, 18% forward ports. | Never need a forwarded port. |
| 50% use a low-powered device such as a Pi. | Everything but GPU mining must run on ARM. |
| Favourites: Home Assistant, Jellyfin, Immich, Plex, Vaultwarden. | Back up photos, passwords and settings first. Films can be had again. |

## Backup

Use [restic](https://restic.net), which encrypts before anything leaves the
machine, stores only what changed, and is known to this audience. We write no
backup format and no cryptography.

- **Back up your apps.** Their folders are mounted read-only. A database is
  dumped before its files are copied; copying a live one can give a backup that
  does not restore.
- **Keep other people's.** restic's own `rest-server`, one login and one space
  limit per person, append-only: a stolen login cannot delete old backups.
- **Two other homes at least.** One host can vanish. The dashboard shows a
  backup as safe only with two copies elsewhere.
- **Check, do not trust.** Each week the owner's box reads back part of every
  copy (`restic check --read-data-subset`), so all of it is read over time. A
  host that lost data is found, and the copy made again elsewhere.
- **Practise restoring.** Each month it restores a few files and compares them.
- **The fire drill.** The owner starts it, with the key typed from paper. It uses no
  cache and nothing else kept here but the place's login, which a lost box gets
  again from its friend. One app at a time, so it needs room for the largest only.
  What it could not try or find is named, and then it has not simply passed.
- **The recovery key is on paper.** Without it nobody can restore, us included.
  Setup does not finish until the owner has typed part of it back.

- **Leave out what can be had again.** Folders within an app can be skipped, with
  their sizes shown: a film library must not fill a friend's disk. The page always
  names what is not backed up.
- **Say so when it goes wrong.** One address, ntfy or a webhook; Home Assistant
  turns that into email or anything else. A friend's box being off for a night is
  not worth a message, so that waits a day. A dead box cannot speak, so whoever
  keeps its backup is told after 3 days of silence.

Any other app that speaks restic, such as Backrest, can use the same space.

### Why not store backups in the node

Pinning files on Lattice nodes looks like the natural way. It is not safe for
this today:

- Pins are in the node's chain storage, so **a wipe deletes them**, and some
  upgrades require a wipe.
- lattice-sponsor sells a pin once: no term, no renewal, no promise, and a
  1 GiB limit by default.
- At Hearth's default 10,240 bytes a coin, 100 GB costs about 10 million coin.
- Anyone who learns a CID can fetch it. Encrypted, but still public.

Lattice should hold what is small and must be agreed on: who keeps what for
whom, until when, for what price.

### Friends first, then strangers

1. **Friends.** Two people swap invitations: "I keep 200 GB of yours, you keep
   200 GB of mine." No coin. Needs a way for the boxes to reach each other: at
   first the VPN or tunnel people have.
2. **Strangers, for Hearth coin.** Below. Not started until friends works.

### Strangers, for Hearth coin

Not built. Coin, not swaps: a swap needs two strangers who want the same space from
each other at the same time. With coin, a box earns from anyone and spends with
anyone.

- **The list of keepers is an ordinary Hearth app**: a small public chain, leased
  from Hearth hosts, on which each address edits only its own entries (Hearth's
  `own-keys` rules). An entry gives the space, the price for a week, and how to ask
  for an invitation.
- **The backup is the one friends use**: the same invitation, space limit,
  append-only server and weekly check, straight from box to box. No chain holds it.
- **Paid by the week, after the check.** It passes: the owner's box sends the next
  week's coin, a plain transfer on `Nexus/hearth`. It fails: no more coin, and
  another keeper gets a copy. A bad keeper costs about a week's coin, so there is
  nothing to refund or judge.

The market itself cannot list space: its offers describe hosting a chain, and its
rules are fixed. It does allow plain transfers, so it needs no change.

lattice-sponsor could help someone with no coin: it pays fees for a little mining
work, and with payouts on, pays coin for more of it.

What this does not solve:

- **Trust.** One person can post many entries, so three keepers may be one machine.
  Small first purchases, more copies than with friends, and a keeper's history help.
- **Ransom.** A keeper can ask for more on the day of a restore. More copies help.
- **The list costs coin to host**, from two hosts at least, and someone must pay it.
- **More to follow**: the market and the list, beside Nexus.

## Hearth

The box runs `hearth sell` against its own node, turned on in the dashboard:
pick a price and how much to give, see what is leased and earned.

- Hearth's node, sponsor and tunnel downloads are x86-64 only on Linux. ARM
  boxes cannot sell until lattice-sponsor has an ARM build.
- Hosting is a promise to a buyer, so it runs all day. The power schedule never
  stops it. Hearth also mines every chain it hosts all the time, so its
  processor use is a cost to show before turning it on.

## Mining when power is cheap

One question decides everything that can wait: **may heavy work run now?**

- **A timetable** in local time: "every day 20:00 to 06:00". Covers
  time-of-use and free-nights tariffs.
- **A switch** other software can set. Home Assistant turns it on for a low
  price or spare solar. If it goes quiet for an hour, the timetable rules.

Mining, backup checks and clean-up obey it. New backups do not wait: they are
small, and a late backup is a lost one.

- **Processor:** the miner gets the lowest CPU share, so other apps go first.
- **GPU:** it does not make way for other apps by itself. From inside a container
  it cannot reliably see who else uses the card, so the hours or the switch decide.
- **Miner:** the Rust `lattice-miner`, which stops cleanly within seconds.
- NVIDIA first. The CUDA parts are gigabytes, so it is a second image.

### What mining gives today

Measured from mainnet at block 7,417. The network averaged about **2.9 GH/s**
over the last 100 blocks, which came every 3.6 hours against a target of one.

| Hardware | Speed | A Nexus block (1,048,576 NEX), on average |
|---|---|---|
| Apple M-series GPU | 834 MH/s (lattice-miner's own figure) | every 13 hours of mining |
| 8 processor threads | about 80 MH/s (10 each, same source) | every 5.5 days of mining |

These fall as soon as others join: ten such GPUs would be nearly three times
today's network. So the dashboard shows blocks found and power used, **never a
profit**. A free-nights plan may still charge delivery, and usually costs more
by day.

## Order of work

| Step | Holds | Done when |
|---|---|---|
| 0 | Node and dashboard in one container. | The container test passes in CI. |
| 1 | Back up your apps, and keep a friend's. | A box is destroyed and its apps come back from a friend's. |
| 2 | Timetable, switch, and mining. | It mines only inside the hours, and gives way to other apps. |
| 3 | Hearth selling from the dashboard. | A buyer's chain runs on a home box. |
| 4 | Backups kept by strangers, for Hearth coin. Not before friends works. | A stranger keeps a backup for a month, paid each week, and it restores. |

## Simple

One file to paste, one line to change, one code to swap. Each of these was a step,
and is not any more:

- **A VPN or forwarded port**, by iroh's dumbpipe: a small program that connects two
  boxes by key. An invitation holds the friend's ticket and password.
- **A time zone**, taken from the browser at setup.
- **Where apps keep data**: the apps' folder and Docker's volumes, both.
- **Guessing what is sent**: the first backup shows its size, and waits.

## In place of iCloud

Yes for photos, files, calendars, contacts and passwords, with Immich,
Nextcloud and Vaultwarden: apps people already trust, which we back up and do not
rewrite. No for a phone's own backup over the air, Find My, Messages and Health:
Apple lets only iCloud do those. So it says "in place of most of iCloud", never
"an iCloud replacement".

What decides it for a household is not features but whether the photos survive,
which is what the backup is for.

## Not doing

- An app store, or managing people's other containers: Portainer and others do.
- Asking for the Docker socket, which is root on the machine.
- Our own electricity price feeds.

## Found out while building

- `rest-server` limits space per process, so each friend has their own.
- Old copies are deleted only on a day the keeper allows. A stolen login alone
  cannot.
- restic keeps trying a silent host for many minutes, so the box asks first
  whether it answers.
- The node's miner stops only at the end of a batch, so batches are kept to seconds.

## To find out

- How often two homes connect directly, and how fast iroh's public relays are when
  they do not. They are free and promise nothing; a relay of our own is the way out.
- How a phone fares with the three apps over weeks.
