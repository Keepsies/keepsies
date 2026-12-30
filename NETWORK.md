# The network layer

Decided 2026-12-30. What two boxes must agree on to keep and serve data for each
other, and nothing else. Below it is the chain, which everyone agrees on: coin, the
public list, signed promises, proofs asked for and given, and the height, which is
the only clock here. Above it are the clients, which nobody else needs to agree
with: what to encrypt, how to cut it, whom to choose, when, and what a person sees.
A client may speak of days. This layer has only blocks.

It is three things: **signed deals, one running count for each pair, and proofs.**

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
   remembered, and the bill begins at that height. More room is the same step again; the bill changes at the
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

To have one count, the two must know each other: a box shows, signed by its name as a keeper, that an
account is its own. That is a choice. One that stays unknown has a count with only its own side in it, and pays coin.

## Serving

For public files a deal has a second line: so much coin a block for a part of a busy line. It is no term
of the keeper's, as speed cannot be proven: the buyer names it, watches the speed, and moves it. The two lines are
billed apart. Coin for room buys no part of the line, and coin for the line no room. Only the total is one.
Public files are not promised for any time, so without credit the bill stops with the service.

## What this replaced

Weeks and days between boxes; passwords; a bill for what was measured to be there; the week a payment held room;
the days kept after the pay; accounts remembered before they paid, and the limits on them; and the
swap of two bills, with each side's word on what to set off.
