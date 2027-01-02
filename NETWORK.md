# The network layer

Decided 2026-12-30. What two boxes must agree on to keep and serve data for each
other, and nothing else. Below it is the chain, which everyone agrees on: coin, the
public list, signed promises, proofs asked for and given, and the height, which is
the only clock here. Above it are the clients, which nobody else needs to agree
with: what to encrypt, how to cut it, whom to choose, when, and what a person sees.
A client may speak of days. This layer has only blocks.

It is three things: **signed deals, one running count for each pair, and proofs.**

> **Being changed, decided 2027-01-02, not built yet: [A contract is a root](#a-contract-is-a-root).** It replaces room that is set
> aside. Until it is built, "A deal" below is what the program does.

## Keys

There are no names or passwords. A box has a key for each box it deals with, made
from its recovery key, so that two keepers cannot tell that they serve the same one.
That key is the account. It signs every request, and it is the buyer's address on the
chain if a promise is ever disputed.

A request is signed over: the keeper it is for, what is asked, the height, and the
body (for a file its length: the file has its owner's seal inside). One from more than
60 blocks ago, or as far ahead, is refused. To hear one is to be able to repeat it for that
long; it gives what is encrypted, or stores again what is there.

## A deal

A keeper lists four terms and its free room on the chain:

| Term | |
|---|---|
| `rate` | coin for a TB for a block. It need not be whole |
| `answer` | blocks it may take to show a piece |
| `hold` | blocks each signed promise is good for |
| `proof` | coin it is paid for a proof on the chain |

1. **Offer.** It lists them.
2. **Open.** A buyer asks for room. The keeper signs the deal: buyer, room, terms, height.
   It remembers nothing yet, so any number may ask. The offer stands for `hold` blocks, while there is room.
3. **Pay.** The buyer sends coin to that deal's own address, and shows the deal again. Now it is
   remembered, and the bill begins at that height. The keeper keeps the buyer's signed request too, and gives it back when asked:
   a new box with only the recovery key sees from its own signature what it had asked for, whatever the keeper says. More room is the same step again; the bill changes at the
   height both signed.
4. **Store and fetch.** Storing takes credit. Fetching does not.
5. **Prove.** The buyer checks for free, and asks on the chain when it fails or is silent for
   longer than `answer`.

**The bill is room x rate x blocks.** It is for the room that is set aside, full or not: a keeper cannot
sell it twice, and both sides get the same number without believing any
measurement. A client that wants to waste little asks for little, and for more as it grows.

**Room only grows.** What was promised must be kept until the promise ends, so it cannot be given back
sooner. A deal ends when it is no longer paid: the keeper lets the data go when `hold`
blocks have passed since there was credit, and no promise is still good. Until then all of it can be
fetched, and what that time costs is on the bill of an owner that comes back. There is no term
for "days kept after the coin runs out": nothing could enforce one, and `hold` is enforced.

A keeper that is away for a while is still paid by the bill. Its buyer sends it no more coin while it is
silent, asks it on the chain, and replaces it: that is what its silence costs.

## A contract is a root

Room is no longer set aside. What a buyer pays for is what its keeper has signed for and shown, and nothing else.

1. **Terms.** The keeper signs its rate, `answer`, `hold`, `proof` and an address for this buyer. No room is named or kept free.
2. **Pay ahead.** The buyer sends coin there, as before. A stranger gets no credit. Nothing uses the coin up yet.
3. **Send.** The buyer sends files. The keeper takes what it has room for.
4. **Contract.** The keeper signs the new root of all it holds for this buyer, old files and new. The buyer works out the same root from the
   keeper's list, where each file is under the buyer's own seal. It asks for blocks that the keeper cannot foresee, old and new. Only when they are shown does
   it sign too. With both names on it, the contract says: this root, so many bytes, from this height.
5. **The bill is the contract's bytes x rate x blocks**, until the next contract. Both have the list, so both get the same number.
6. **More files, a new contract.** Its root covers all the one before did. That one stays good until its `hold` ends, so nothing signed for can be dropped.

The root is for one buyer. One over all that a keeper stores would change with each customer's every file, and would tell each of them about the others. The chain's
rules know this root already (`root/<host>/<buyer>`, signed by both), so they do not change.

**What each can lose**

| | |
|---|---|
| A keeper that takes nothing, or will not sign or show | It is owed nothing more. It can keep the first payment, which is at its own address |
| A keeper that takes a little | It is paid for a little |
| A buyer that sends files and never signs | The keeper takes no more from it, and may drop what no contract covers |
| A keeper that fails after signing | It is asked on the chain, as now |

So nobody has to guess why a keeper refused. One that earns little gets no more coin, and the buyer hires others for the rest.

**What it costs.** A keeper's free room may go to another, so a buyer that grows may need one more keeper. What is free in the public list is a hint.

**To settle while building:** how long a keeper keeps what no contract covers; that an open dispute does not hide a missing signature; the terms'
text, as today's names the room; and what "used up" means when two boxes share one count.

## The count

Two boxes that deal both ways have **one count of who owes whom, in coin**:

    count = what it paid me - its bills here - (what I paid it - my bills there)

Each block adds what one keeps for the other and takes off the other way round. A payment
moves it back. What is even costs no coin; what is not is paid by one side, in one
payment. There is no rate of exchange but the two keepers' own prices.

Both work it out alone, from the signed deals, the height and the chain. If one denies what the
other keeps for it, it must be paid in coin, and then by the same count it owes that much, and its
own room here is no longer paid for. So a lie undoes itself.

**How much another may owe is each box's own choice**, for all or for one. It starts at none: a stranger
pays ahead. Past that limit nothing new is stored. The most that can be lost is that limit, and
the cost of keeping what is there until the last promise ends.

What a box pays ahead for its own room comes on top. With one count, one of the two always owes, so two that both insist on being
in credit could never deal both ways. But whoever pays ahead has already chosen to have that much with the other, and
loses nothing by letting it be used up in kind. So the first pays ahead in coin, the second need not, and each tells
the other how far it may go.

To have one count, the two must know each other: a box shows, signed by its name as a keeper, that an
account is its own. That is a choice. One that stays unknown has a count with only its own side in it, and pays coin.

## Serving

For public files a deal has a second line: so much coin a block for a part of a busy line. It is no term
of the keeper's, as speed cannot be proven: the buyer names it, watches the speed, and moves it. The keeper's node serves the files, and is told each release's part. The two lines are
billed apart. Coin for room buys no part of the line, and coin for the line no room. Only the total is one.
Public files are not promised for any time, so without credit the bill stops with the service. An app may come
before it has coin, as a sponsor can only pay for a release that somebody names: a keeper remembers a number of those of its own choice.

## Paying without a lock

Asked 2026-12-30: could signed payments be passed around, off the chain, and must coin be locked for it? It need not be.

A signed payment that is held back is worth only what its buyer leaves at the address: on a private chain, one held by a
keeper was refused once the buyer had moved its coin. So without a lock it adds nothing to the count, and what a keeper
may lose is its own limit either way. A lock (coin set aside for one keeper until a height) would mend that, at the cost of coin tied up,
a keeper that must be there before the height, and one more rule in the chain, for a loss that is small already:

- **A buyer** loses at most what it paid ahead, to one keeper of many. Ten days ahead with one of 25 is less than half a day of the
  whole bill. `ahead` and `payEvery` are its own to lower, and one transaction pays all its keepers.
- **A keeper** loses at most the limit it chose, and that is none to begin with.

What costs transactions is keepers collecting. So a keeper collects from up to 63 customers in one (a node takes 64
signatures). Once one has waited `every` blocks, all go along, so customers who came on different days are soon due together, and small
sums are worth a fee together. An address used for nothing else signs first, so its nonce says whether a round was taken: it is never
counted twice. If a customer's coin is gone, as when the chain took a payment back, the round goes on without it. What waits is the keeper's already, at
addresses of its own, so nothing is at risk meanwhile. Tried on a private chain: 70 customers in two transactions.

A lock is worth another look if keepers are to be paid by many strangers for moments, not for weeks.

## What this replaced

Weeks and days between boxes; passwords; a bill for what was measured to be there; the week a payment held room;
the days kept after the pay; accounts remembered before they paid, and the limits on them; and the
swap of two bills, with each side's word on what to set off.
