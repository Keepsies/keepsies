# Acorndrop: product design

2026-12-26. Its own product, which uses Lattice and is not named
after it. Acorndrop: a squirrel keeps its acorns in many places, and finds them
again. Until 2 January 2027 it was called Keepsies. What was made under that name keeps it, since a
backup could not be opened without: the word keys are made with, what machines say to each other, the
marker in its own folders, and the chain `Nexus/keepsies`. Steps 0 to 3 are written; the README says what is tested.

## The product

**Your backups are kept by a network of other people's machines, and yours can earn by
keeping theirs.** The same box runs a Lattice node, hosts apps through Hearth, and
mines when power is cheap.

Decided 2026-12-28: it is a public network for backup and delivery, with two kinds of client,
homes and apps. The delivery half, public files served to an app's visitors by the boxes that
hold them, is neither designed nor built yet.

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
backup format and choose no cryptography. One thing of restic's we write ourselves, as it says how: what a
backup on the network begins with (below, *One key, one backup*).

- **Back up your apps.** Their folders are mounted read-only. A database is
  dumped before its files are copied; copying a live one can give a backup that
  does not restore.
- **Keep other people's.** restic's own `rest-server`, one login a person,
  append-only: a stolen login cannot delete old backups.
- **Away from home.** The page shows a backup as safe only once the network has it.
- **Check, do not trust.** Keepers are asked for blocks at random about once a day, which costs
  almost nothing to send. Each week restic checks its index, and of a disk at home it
  reads an eighth back.
- **One file back.** What a person loses is a file, so the page finds one by a part of its
  name in every backup, since a lost file is missing from the newest. It can also be looked
  for by folder and date. It goes where its owner says, by the machine's own folder dialog or
  as a download. A folder asked for from another device lies in the box's own folder first and is
  downloaded from there as one zip, stored and not packed, so its length is known and a download
  that was cut off shows. It is not deleted after that, for someone may be using it there; the
  page offers to. Nothing is replaced: the date is put behind a name that is taken, because
  the one that is there may be the better one. Reading takes no lock, so it never waits for a
  backup. Every place is looked
  in, since one may have what another never had, and one that does not answer is named. The box's own settings hold the key and are not in any of this. No previews, no
  putting back over the original, no search inside files.
- **Locks of the dead.** A machine that is switched off while it clears old backups leaves a
  lock, and every later backup would fail. A backup that is kept out takes away the locks
  older than half an hour, each by its name, and tries once more: a restic that runs renews its own every five
  minutes. Younger ones are left, though restic would take some for dead: it judges by this
  machine's name and processes, and two machines of one name on one disk would lose a backup.
- **A silent place.** Once one place has answered, the others get ten seconds more and are
  then named as slow, and *Keep looking* waits for them. With nothing found yet they are
  waited for anyway.
- **Practise restoring.** Each month it restores a few files and compares them.
- **The fire drill.** The owner starts it, with the key typed from paper. It uses no
  cache and nothing else kept here: it finds the keepers on the list with that key, as a
  new box would. One app at a time, so it needs room for the largest only.
  What it could not try or find is named, and then it has not simply passed.
- **The recovery key is on paper.** Without it nobody can restore, us included.
  Setup does not finish until the owner has typed part of it back.

- **Leave out what can be had again.** Folders within an app can be skipped, with
  their sizes shown: a film library must not be paid for every week. The page always
  names what is not backed up.
- **Say so when it goes wrong.** One address, ntfy or a webhook; Home Assistant
  turns that into email or anything else. One keeper being off
  for a night is not worth a message. A dead box cannot speak, and its
  keepers do not know whose it is, so nobody is told yet: to be solved.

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

### The network

Decided 2026-12-26: no backups between friends. Anyone may offer room to the network
for the chance to earn, and every backup goes to the network. The app shows it since
2026-12-27; its chain has run since
2026-12-28, and it opens once there are keepers on it.

- **A chain of its own** (`rules/`, `chain/storage.json`), decided 2026-12-27. The rules
  below were first added to Hearth's market. A policy cannot be changed, so that meant
  beginning Hearth's chain again, and others had begun to host and mine there: they
  would have lost their coin, and two chains at one path compete by work. Apart, neither
  waits for the other, and this one's policy is only what storage needs. All of storage
  is on it, payments too, so an owner needs one kind of coin.
- **Its settings**, for good: it has run since 28 December 2026 (first block
  `bafyreieu3juvhw6cgmmkr6o4upzdc3hgtmoqadjnhefojdmkw56ekgu4d4`). A block a minute, as an owner waits for a few when
  it hires. 1,000 coin a block without end and no premine, as for Kindling: this coin is
  for spending, and a box that comes late must still be able to mine some. Difficulty
  follows within an hour, so that not much is given away at the start: one and a half
  days' coin or so, to whoever mines first. A block adds at most 250 KB that stays for
  good, a quarter of what the other chains allow: filling it costs next to nothing, and
  every home box has to hold it. That still takes 54 answers a block, 78,000 a day. The rules
  set no size of their own, for an entry or a piece shown: these limits do, and both sign the tree.
- **What two boxes agree on is a layer of its own** ([NETWORK.md](NETWORK.md)), decided 2026-12-30: signed deals, one running count for each
  pair, and proofs, all in blocks and all signed by keys. No passwords, weeks or days between boxes.
- **Terms are the two sides' own.** A keeper lists its price, its blocks to answer, the blocks
  each promise lasts, and its price for a proof. An owner says how far
  ahead it pays, and the worst of each it will take. They are fixed for an owner when it comes.
  The program's numbers are only what both start with.
- **Nothing that is somebody's to decide is fixed** (`src/choices.mjs`), decided 2026-12-30. Every number that is about
  worth, time, risk or room is in one table: whose it is, what it starts with, its limits, its name on the page. The
  defaults, the checks and the page are all made from it. So the owner says over how many boxes a file goes and
  how many may be lost, how far back lateness counts and what counts as having had its time (it
  judges for itself alone: a keeper has no say in it), and what fees it offers. A keeper names its price for a proof;
  an owner says the most it takes, so one that makes itself too dear to ask is not hired.
  What is not in the table is no choice. Two boxes must have it the same: the chain's rules, how files, trees
  and messages are written, a block as the time a price is for, how old a signed request may be, 200 pieces asked for at once.
  Or it is how machines work: time-outs, how often to look for news, what fits in memory. Shares worked out of a choice, such as looking twice within
  the days a keeper may be away, follow it. And the
  page's own safety is not for sale: a device is paired once with a code that works once, a wrong one costs a second, and there is no password.
  A page only its own machine can reach is open to that machine.
  An owner hires none that can be asked for a
  shorter time than it may be away: it could go silent and never be asked.
- **Waiting has a price, and a promise not to keep one waiting is enforced.** The blocks to answer are
  how long a keeper may take. Fewer are worth more: such a box is always on, and risks its name on each restart. A day's
  blocks let disks sleep, and cost less. An owner says how many quick keepers it wants, and how quick; the rest
  are hired for what slow ones cost. 10 quick of 25 are enough to restore from. Each file's first parts go to those, and a
  restore asks them first.
  Nobody is quick for saying so. A keeper that is silent to its owner for longer than it promised is asked on the chain
  then, with the same blocks to answer, and not days later when its owner has had enough of it. If it does not, every
  owner sees it and none hires it; if it is late, that stands on the chain for good. How far back to count it, and how often is
  too often, each owner says, and one that is late too often for its owner loses it.
  So a promise of an hour is held to in about three: an hour to be looked at, an hour of silence, an hour on the chain.
  The chain cannot see seconds, nor whether a whole file came. A list entry has no place to claim either: for public
  files an app measures them, and pays by that ([DELIVERY.md](DELIVERY.md)).
- **No keeper is looked at more often than it promised to be there**, but after it was given something. Lost
  data at one that promised a day is found within about a day, not an hour.
- **Late by blocks, judged by the clock too.** The chain counts in blocks: an answer can only
  come in one, so by the clock alone a stop in mining would make keepers late with no way to
  answer, for good. But after two days with no miner 1,440 blocks go by in a minute or so. So
  an owner's box holds nothing against a keeper that had less than three quarters of its
  time since it was asked, an hour's blocks counting for an hour at most, and asks nobody while
  blocks run that fast. This is the program's to judge, and can change; the chain's rule cannot.
- **Never use this path, or a box's real key, on a test network**: a root signed there is good here.

- **Any 2 parts in 5 make it whole** (`src/code.mjs`, `src/spread.mjs`). restic talks to a
  small server inside the box, which cuts each encrypted file into parts with
  Reed-Solomon coding, one to a keeper: up to 25 parts to begin with, any 10 of which are enough; with
  fewer keepers, the same share. It takes 2.5 times the room. Three whole copies take 3
  times, and are lost with three keepers; this is lost only when 16 of 25 are.
- **No list to lose.** A file's name decides which keepers hold it. Each part carries a
  seal made with the recovery key, so a part that was changed, swapped or made up is
  known, and nothing about it need be written down anywhere.
- **Any amount.** More data is more keepers, each holding what it has room for. Nothing
  stored has to move when one joins.
- **As safe later as it was meant to be** (`repair` in `src/spread.mjs`, 2027-01-01). A file is cut for the keepers there are. What was sent to the first three was lost with those three,
  though there were 25 by then, and the page said any 10 of 25 were enough. Now, whenever keepers come or go, a file that bears less than one sent today would gets more parts: the gaps filled,
  or cut anew for the keepers that have none of it, whichever bears more. Keepers delete nothing, so the first copies stay and are paid for; the file takes more room than 2.5 times, in return for never being less safe on the way.
  The page shows what was counted on the keepers' own signed shelves, never what the code would give. A count is kept with who the keepers were and how files were cut: when that is not how things are, it is not shown and a repair is due,
  so no restart can lose one. Files that found no place are tried again after an hour, then two, up to a day; before, never. A keeper that is full, silent or not yet paid is passed over by itself: when one full keeper ended the round for all, a reviewer lost 23 files of 41 to it.
  A file that broke off while it was sent leaves parts nobody can complete or delete. Whether what is not whole is such a leftover or a loss is for restic to say: data that cannot be made whole is left out of the list it gets, so its check
  misses what a backup needs and nothing else. When a count finds less than the one before, that check is due at once, in the owner's hours or not, and the number waits for it. Noting down each file that is being sent was built first: it hid a real loss and told a false one. What could make good for a loss is not built.
  An index or a snapshot is another matter, for restic reads every one it is told of before it does anything, and one it cannot read stops all that comes after. So the machine keeps each of these, small as they are, until enough keepers have it,
  and sends what is left over when restic next asks for the list. It is never read from here: a backup that only this machine can read would pass for a safe one. Leaving them out of the list was not chosen: a new machine that found too few of the keepers would take the backup for empty.
- **A loss is told only when it is proven** (2027-01-02). "I do not have it" from every keeper known proves nothing while others are not found, as on a new
  machine. Each part says under the seal for how many it was made: when that is more than were ever known here, those let go included, the page says how many are
  found, and the others are looked for at once. Not seen: a file cut for fewer than there are keepers (`wanted`), when those found are as many as it was cut for; and a
  new machine that found one and then hired others, who hold none of it. It is trouble like a loss and stays until a check is good: only the words differ.
  A new backup may mend what was damaged, so a check follows it at once.
- **A backup that is gone is begun anew by its owner's word** (2027-01-02), never by
  itself: another disk may be connected in its place, and one who is not told
  would believe that older versions are still there. The word only takes away what
  was noted of the old one. Is it there after all, it is gone on with.
  "Gone" is said only when it is: a disk of which only the folder is left that
  it was connected at is not connected; on the network all
  are asked once more who keeps it. What is left of an old backup on a disk is
  renamed, since restic begins none beside it, and never deleted.
- **Trouble opens a window on a Mac** (2027-01-02), for an owner who gave no address
  and does not look at the page. Not a notification: that needs a permission, is
  gone after seconds, and one that was not delivered gives no error. The window
  needs none and stays. Nothing waits for it, and it takes no keyboard from
  anybody. It counts as told once answered; when what it says is no longer so it
  closes. That trouble has ended is not told in a window.
- **What was lost and is still here is sent again** (2027-01-02). restic takes
  what its indexes name for stored, so after a loss every later backup says
  "saved" and sends none of it. After a proven loss Acorndrop writes each index
  that names some of it anew, without it, sets the old one aside on this
  machine, and makes a backup that reads every file again. Then a check of the
  whole, or, when older versions are gone for good, of the newest backup alone;
  only that ends the warning, and the page says what was lost. Nothing is called
  lost while a keeper does not answer: then the page says that the check failed
  and that it is not known yet whether anything is lost. That is trouble, no
  new backup ends it, and it is told like any trouble that lasts; checks, not
  backups, look into it again, for each backup stays and costs. A
  check that is good only if a keeper that is away has what the others lack is
  no good check. What no index names is left out of that. Nothing is deleted, and a proof can be
  wrong: a file that can be made whole again counts again, and when more keepers
  are found all that was set aside is looked at anew. `restic repair index`
  would read much of the backup to learn the same. Where an index is lost and
  its data is not, that data is sent again rather than read through; the older
  versions only it named are given up. A disk is not repaired this way: what
  fails there is the disk.
- **Reading goes on with what can be read** (2027-01-02). restic reads no backup
  while one that is listed cannot be read, so a new machine with the key could
  get nothing back though its newest backup was whole. A read that failed is
  tried once more with only the backups and indexes that can be read then, and
  the page says that there are others. Nothing is noted as lost from it. When
  none can be read it fails: never is that taken for an empty backup. A practice does not go on with
  less: on the machine that made the newest backup it fails without it.
- **The paper is all a new box needs** (`src/identity.mjs`). The coin and the key for
  each keeper come from the recovery key. A new box asks every keeper on the list
  whether it knows that key. Nothing public says who stores what, and two keepers
  cannot tell that they serve the same owner by its keys. (Payments can show it: one
  address pays them all.)
- **One key, one backup** (`src/repository.mjs`), decided 2027-01-01. restic begins a backup with a key and settings made
  by chance. A new machine that could not reach the old keepers began another, and once they were back both lay
  under one key, mixed, and neither could be read. So what a machine's backup begins with is made from the twelve words, and is the
  same each time. Begun twice by this version or a later one, it is still one: everything either put in it is there, in one list. It is as secret as before: only the words
  open it. It is not made from the machine's coin key, which a wallet can give out by itself. Nonces come from the text they are used for, so no two texts share one. Not chosen: another machine number for a second beginning, as
  two could still meet on one number; and keeping the two apart by a mark, as then one of them has to be looked for.
- **An old backup that comes back late is read beside the new one** (`apart` in `src/storage.mjs`), decided 2027-01-01. A machine that had to begin anew
  still looks for the old one every hour. When all of it can be read it is one more place to get files back from. Those that keep it do not
  join: they get no coin and nothing to keep, and are not hired. Each is asked first whether it holds anything of this owner's, for to ask for room
  would make the old account larger and use up what was paid for it. A machine with no backup on the network yet goes on from the old one instead. Letting them join was tried, and one that came back alone, or held a
  backup begun by chance (0.2.0 or earlier), stopped a healthy backup. So the old one lasts as long as it is paid for, and the page says so. The next machine
  with the same words finds both as one, unless the old one was begun by chance: then they still mix there.
- **The list** (`src/ledger.mjs`) is on that chain: `storage/<address>`, one entry a
  keeper, that only it can write, with where it is, its price and its room.
- **Pay as you store** (`src/keeper.mjs`). Each account has an address of its own, so
  what that address received is its credit, and storing uses it up. Nothing is taken
  before the first coin. The bill is for the room set aside, full or not, block by block. When the credit ends, what is there can be read
  until the last promise is over, 14 days to begin with: an owner whose box died must be able to come back. What that time
  costs is owed, not forgiven. One that paid nothing holds no room, is not remembered, and no program is started for it.
- **Coin burned is a keeper's name, on a chain of its own, Kindling** (`draw` in `src/network.mjs`).
  A keeper burns that chain's coin at an address made from its own, a plain transfer
  nobody can undo; the chain needs no rules. The storage chain's policy cannot be
  changed, only the chain begun again, with all coin on it gone: names must outlive that,
  and can serve more than one market. An owner draws its keepers by chance, weighted by coin burned;
  none burned, never drawn. It is the share of all burned coin that counts, so splitting
  into many names wins nothing. In a simulation with 400 false names, 30% of all burned
  coin gets the 16 parts of 25 that can destroy a backup from 1 owner in 2,500; 20%, from
  none of 40,000. Coin buys a chance, not a price: one asking over twice the usual price
  is not hired. Burned, not locked: a lock needs someone to judge when it is returned or
  taken, and what it costs a cheat is only the wait.
- **No limit on what one name may hold**, decided 2027-01-02. Somebody had mined 40% of all kindling in
  its first week (none was burned yet; what is burned is what counts). A limit for each name is met by splitting into many, and a keeper's address tells
  nothing either: homes behind one tunnel company share theirs. So no such rule was added: it would
  only look like safety. What helps is more coin burned by others, and more keepers. One with 30% of
  all burned coin holds enough to destroy 1 backup in 37 with 3 keepers, 1 in 94 with 10 and 1 in 2,205
  with 25; with 40%, 1 in 16, 18 and 76 (calculated, each keeper drawn by itself), at the first hiring.
  It can destroy, not read.
  So three keepers are enough to try it, not to be a person's only copy.
- **Each owner has an order of its own, and keeps it** (`fixed` in `src/network.mjs`), decided 2027-01-02. Keepers were drawn
  anew for every place that fell free. Honest ones come and go, and a cheat's names can stay: each free place was
  another try for them, until they had nearly all. Now what a name draws with an owner is made from the
  owner's twelve words and the name: always the same, and nobody else can know it. Another try takes another name, and coin burned for it. This is rendezvous hashing,
  long in use to spread data over servers. Simulated twice, by two hands: 100 honest keepers, each that leaves replaced by a new one,
  a cheat whose names never leave, in 2,000 names (with 25 names it does far worse), 25 places. Backups it could ever destroy:

  | Share of burned coin | Every honest one replaced | Drawn anew | Own order |
  |---|---|---|---|
  | 20% | 5 times | nearly all | 1 in 11,000 |
  | 30% | once | 1 in 2 | 1 in 280 |
  | 30% | 5 times | nearly all | 1 in 84 |
  | 40% | 5 times | all | 1 in 6 (400 names) |

  With few keepers it helps little: after 5 times 1 in 13 with 3 keepers and 1 in 83 with 10 at 20%, 1 in 5 and 1 in 9 at 30%.
  The order is used when a place is free, and nothing is moved for it. The cheat's part of the places still grows, slowly: from 21% to 31% after 20
  times. Moving a place to each newcomer that comes before it stops that, for twice the traffic, and destroyed as many
  backups. Swapping places at random, each once a year, was far worse than the order. Those hired before this keep their places.
- **One that was only away may come back, as a newcomer** (`back` in `src/network.mjs`), decided 2027-01-02. Out for good, honest ones run out: simulated
  with 100 that each were away once, and no newcomers, a cheat with 20% came to half of the places. So one that had signed for what it
  had, and was away too long or late too often, may be hired again after `kept`, the blocks this owner wants things kept (14 days to begin with). That is the owner's own number: in a
  first try it was what the keeper had promised, and one that promised a single block was paid ahead anew every three hours. It must have closed
  the old account, as an honest one does by itself some time after its coin ran out. With the old account it would be paid for the time it was away.
  One that lost something, or took coin and never began, stays out. One that is silent after each payment can still be paid
  ahead once in each such wait: less than an honest one earns, and it must hold the data to answer for its signature on the chain.
- **One that was paid for an offer and then has no room is out for good** (2027-01-02). It was forgotten as if nothing had passed between them, and hired and paid
  ahead again in the same round: 51 times in two days, in a test. An honest keeper whose room went to another between its offer and the payment
  is out with that owner too. It has the coin, and the owner cannot tell the two apart.
- **One that is paid takes what fits in the room it sold, and signs for it** (`#does` in `src/network.mjs`), decided 2027-01-02. Proofs only reach what a keeper signed for. One could
  refuse every file, or list them all, keep none and never sign, and be paid in full while the owner was told that all was safe. Now one that lacks a part it was asked
  to take, drawn by chance, though it has room by its own list, or that will not sign though it is paid, gets no more coin until it does. It is out for good when it still
  does not after `away` blocks, or when its pay runs out, and was asked `tries` times. Until then it counts as failed in how many more may fail.
  Not at the first refusal: an honest one may have been away or not have seen the payment, and the owner's own machine may have been off. Why it refused is not asked, as
  it could say anything. The part is offered again each time after twice as long, since each time the file is fetched from the others. What was asked is kept over restarts.
  A keeper may set the largest file it takes, but not below 64 MB: lower, an honest one would refuse what every backup sends.
  What is left: one that refuses each part at first and takes the one it is offered again is paid and keeps little. It signs for what it keeps, and only that counts as kept.
- **Two wallets from one key** (`src/storage.mjs`). A keeper's address is on a public list; the one
  that pays for the owner's own backup is another. They do meet: the first lends the
  second its first fees, and gets what it earns. It fetches only what was used up, so an
  owner's unused credit stays where a new box of theirs can count it.
- **Any number to begin with, from 3.** With few keepers each takes a larger share, and an
  account grows while its keeper has room. Three hold a whole copy each.
- **Kindling's settings** (`chain/kindling.json`), for good once it runs. A block each 10
  minutes: burns are few, and it is cheap to host. 1,000 coin a block with no end to it
  (a halving after 1,000 years) and no premine: it is the share of all coin burned that
  counts, so if less were made each year the first would stay first. This way the first
  month's coin is 8% of all after a year and 1% after ten. Difficulty follows within an hour:
  a new chain starts at the easiest, and blocks pour out until it has caught up. At 6 hours
  that is 8 days of coin for whoever is first; at 1 hour, a little over one.
- **A root both sign, and proof only when asked** (`rules/`, `src/merkle.mjs`, `src/shelf.mjs`).
  What a keeper holds for an owner is a Merkle tree of 1 KB blocks. Every round both sign
  its root, good for 14 days, and the owner keeps it: nothing goes to the chain. The
  owner then asks, in private and for free, for 100 blocks at random. One in ten missing
  escapes that once in 38,000 times. If the keeper fails, the owner puts the root on the
  chain and asks for that block there. The keeper has as many blocks as it chose, any number: they are on the list, in what
  both sign, and fixed for an owner when it comes, like the price. An owner says how many it
  will take: three days of them unless changed, as it lets one be away for as long. A root is
  good for as many blocks as the keeper chose, 14 days of them to begin with, and that many more, or a slow keeper could never be asked. The chain's rule takes only
  the block and its path up to the root, and nobody can remove a demand that was not
  answered: every owner's box then passes that keeper by, and the coin it burned is worth
  nothing. A late answer is taken and marked late, for good. The chain lets an owner ask
  as often as it pays to, so to be late once frees a keeper from nothing; this
  program asks once, as it has hired another by then. How many such days, and how far back, each owner says. Both must sign, or an owner could post a root for data it never gave.
  Only the owner may show a root unchanged, and only with its demand: a free
  one in every block could hold off the answer. The policy knows of roots, blocks and
  paths, nothing of how a file was cut or where its
  other parts are. That is the owner's business, and can change without the chain.
  A transaction is good only at its first signer's next nonce, so an owner has an address
  for each keeper: one root used leaves the others good. It has coin only in a dispute.
- **Look, then pay** (`src/network.mjs`). The owner's box reads back pieces the keeper
  cannot foresee, and pays about once a week, so that it is as many
  days ahead as the owner chose, by its own count and never the keeper's. Ten days, unless the owner says more: longer keeps a backup whose
  owner lost everything, and is lost with a keeper that fails. The chain has no say in it. With too little coin for all, those that keep something already are all paid for
  about the same, shorter time, and none that was only just hired. One that is owed so much that nothing would be left for the rest waits too, while more than half are paid. A few paid in full would leave too few to go on with, and all or nothing left nobody paid. Each payment stays on the chain:
  paid every hour, some 18,000 owners would fill it, and weekly some 360,000. One that lost or changed something is dropped at once, one that is away
  after three days, or as many as the owner says; another is hired and the missing parts made again.

What this does not solve:

- **A young network is cheap to capture.** With little burned in all, a little more is
  most of it. Until much is burned, keep another copy, on a disk at home.
- **Proof of having is not proof of giving.** A keeper can answer the chain and refuse its
  owner. The other parts are for that.
- **Nobody asks for a dead box.** Once its last root ends, 14 days on, nothing can be asked.
- **Giving is a promise.** While a signed root is good the chain can make a keeper show what it has, not hand it over, and nothing stops it
  asking for more on the day of a restore. Needing only 10 of 25 helps.
- **No coin, no backup.** A new machine mines its first coin itself (below).
- **A keeper cannot leave well.** It can take no one new, but those it keeps stay until they
  go. Going dark costs it its name. An owner's box should move off one that left the list.
- **Nothing is deleted yet**, so a backup only grows, and so does its price. A deletion
  should wait two weeks at the keeper, so that a thief with the box cannot wipe it.
- **A new box asks the whole list.** Fine for hundreds of keepers, slow for many thousands.
- **The box sends all 2.5 times itself**, so a first backup takes 2.5 times as long as its
  size suggests. And to make one missing part again it must fetch a whole file's worth.
- **Kindling costs coin to host**, and must be mined well: whoever mines most
  of a young one gets most of its coin, and so most of the names.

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
| 1 | Back up your apps to the network, and earn by keeping others'. | A stranger's machine keeps a backup for a month, paid each week, and it restores on a new box from the paper alone. |
| 2 | Timetable, switch, and mining. | It mines only inside the hours, and gives way to other apps. |
| 3 | Hearth selling from the dashboard. | A buyer's chain runs on a home box. |

## Simple

One file to paste, one line to change. Each of these was a step,
and is not any more:

- **A VPN or forwarded port**, by iroh's dumbpipe: a small program that connects two
  boxes by key. A keeper's entry on the list holds its ticket.
- **A time zone**, taken from the browser at setup.
- **Where apps keep data**: the apps' folder and Docker's volumes, both.
- **Guessing what is sent**: the first screen shows what was found and its size, and waits.
- **Looking for an old backup**: a machine given the key of a lost one looks by itself, every hour until
  it finds it, and says how recent it is.
- **A key before there is a reason for one**: the twelve words come when *Protect these* is pressed, and
  the backup starts once they are on paper. Nothing leaves the machine without them.

The page has two places, *My files* and *Share space*, and *Settings*. They say what happens to a
person's files, in their words: no coin, blocks, keepers or nodes. Whoever wants those finds them in a
card's details or under *Advanced*, at the end of Settings: earnings, publishing, power and mining,
hosting, the node. One name for one thing: "your key", "this machine".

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

- `rest-server` limits space per process, so each account has its own.
- restic keeps trying a silent host for many minutes, so the box asks first
  whether it answers.
- The node's miner stops only at the end of a batch, so batches are kept to seconds.

## To find out

- How often two homes connect directly, and how fast iroh's public relays are when
  they do not. They are free and promise nothing; a relay of our own is the way out.
- How a phone fares with the three apps over weeks.

## One key, many machines

A person's machines are those that hold the same key. Nothing else joins them: there is no account, no
pairing between machines and no list kept anywhere but on the machines themselves.

- **The key is twelve words**, as every wallet writes one (BIP-39), and a machine is an account of it on the
  Lattice wallet's own path, `m/44'/7878'/n'` (SLIP-0010 for ed25519; `src/words.mjs`). The same words in
  the Selfhold wallet show each machine as an account, so what a machine earns is spent from the wallet
  with nothing exported. The wallet's frozen test accounts are frozen here too (`test/keeper.test.mjs`).
- **A number each.** The first machine is 0. Each later one takes the next number, or the number of a lost
  machine it takes the place of. Its coin is that account; its keeper name, seal and door are made from
  the account's key (`src/identity.mjs`), so the wallet sees one account a machine, two machines never
  sign as one, and any machine can work out any other's.
- **Finding each other.** The key and a number also give the door that machine answers at (`homeKey`). A
  new machine tries the first numbers, and whichever answers tells it of the rest (`src/machines.mjs`).
  Every minute each tells the others what it knows, so one that was off hears of a newcomer from any.
- **Any shows any.** Through that door a machine serves its own page to whoever shows the token only a
  holder of the key can make. The page of one machine reaches another's at `/m/<number>/`, so every
  machine is managed from any, with nothing written twice.
- **What it costs.** The key is everything: a machine that is stolen holds it, and the only way to put a
  machine out is a new key on the others. A machine joining while none of the others is on would take a
  number already taken; the page says so and asks.
- **Not built.** Coin is per machine: the wallet moves it between them, the machines do not. A phone has no client and
  pairs with a box through its page.

`test/server.test.mjs` has three machines on one key. Two boxes were also joined on one Mac through real
doors, by hand.

## A machine with no coin mines its own

Decided 2027-01-01. A new machine has no coin, and a backup costs coin. It mines its first itself: every machine runs a Lattice node and a miner already, and
the storage chain's coin comes from its blocks. Nobody gives it any, so there is no grant to abuse, no credit to lose and nobody to ask.

- While a started backup is short of coin the miner runs with `workThreads` threads (1 to begin with, 0 for never) at the lowest priority, whatever the cheap
  hours say: a late backup is a lost one. Short is less than the last payment that failed would have taken, or less than lasts `low` blocks (or `ahead`, when that is more). Then it stops.
- A backup that waits for coin says so, without an alarm, and starts by itself when the coin is there. One clock, kept over restarts and retries, says how long it has
  been short. Coin that comes in slower than it goes does not turn it back, and a payment on its way
  changes nothing. After `tellAfter` days its owner is told, with the reason: the node is behind, the miner stops, or it is only slow.
- What else it finds on the way, a Nexus block too, is paid to the same wallet.

Measured 2027-01-01 at block 7,983 of the storage chain: a block takes 1.8e8 tries and pays 1,000 coin, so one processor thread needs about 20 seconds to two
minutes. A chain makes one block a minute whoever mines, so this slows as others join. At the whole hash rate of Nexus then, 12 GH/s, one thread of 10 MH/s would
find about one a day. When that is too uneven for a new owner, a pool is the way out. Pay-per-share through lattice-sponsor was built and tried first, and taken out again: it needs
somebody to run one, and today nobody has to.

## A machine that shares works for its name

Decided 2027-01-01. A keeper with no kindling burned is never hired, and a machine that only shared got none: it waited for ever. Now pressing Share says that it also works for its name, and it does
(`work` and `#name` in `src/storage.mjs`).

- With `nameThreads` threads (1 to begin with, 0 for never) at the lowest priority, in the owner's hours when there are any, and at any time when none are set. The coin a backup is short of comes first.
- While it has a GB or more that nobody took. A full one needs no better name, so there is no number of ours that says what is enough.
- What it finds while it works for the name is paid to a wallet of the name's own (`nameKey`), and only that wallet is ever burned from. So nothing of the owner's can be: a burn cannot be undone. Telling the two apart in one wallet,
  by what came in when, was built first, and a reviewer got the owner's kindling burned in six ways. While the owner mines with this machine, what that finds is the owner's.
- A machine that shared before this changes nothing until its owner presses the button again, with the words beside it.

It is slow. On 2027-01-01 a kindling block took between 6e9 and 2.75e12 tries within one day, as one large miner came and went: from minutes to three days of one thread, at 10 MH/s.

`test/work.mjs` has the real miner on a private chain, `test/node.test.mjs` when it runs, and `test/server.test.mjs` a machine from nothing to its first backup.
