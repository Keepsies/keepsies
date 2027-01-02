# Acorndrop

A public network that keeps data in pieces on many independent machines, for homes that need
a backup and apps that need their files held and delivered. Acorndrop is one box that:

- **backs up your apps to a storage network**, encrypted and cut into pieces: up to 25
  boxes hold one each, and any 10 of them bring everything back;
- **earns coin with your spare disk**, by keeping pieces for others;
- **serves public files for apps**, if you turn that on and give it an `https` address, and
  **publishes a folder** of your own to keepers that serve it ([DELIVERY.md](DELIVERY.md));
- runs a [Lattice](https://lattice.build) node;
- if you turn them on, mines with spare power when it is cheap, and hosts other
  people's apps for coin through [Hearth](https://hearthnet.io).

With three well-known apps it does most of what iCloud does:
[In place of iCloud](everyday/README.md).

**Status:** the storage network is **not open yet**. Its own
chain, `Nexus/keepsies`, has run since 28 December 2026, but nobody offers room on it yet.
Until they do, back up to a disk of your own. The rest works, and is tested only by its
makers: do not let it be your only backup.

## Install

You need Docker on a Linux machine: a mini PC, a NAS or a Raspberry Pi will do.

1. Paste [compose.yaml](compose.yaml) into Portainer or Dockge, or into a new folder.
   **Change one line**: the folder that holds your apps' data. Apps that use Docker
   volumes are found by themselves. Acorndrop only reads them.
2. Start it, and open port 8088 of that machine. The code it asks for is in the
   container's log:

   ```bash
   docker compose up -d && sleep 5 && docker compose logs | grep "Pairing code"
   ```

   That pairs the phone or computer you are on, which is then remembered: there is no
   password. Another device is added under Settings.

No domain, no VPN, no forwarded port.

### On a Mac

On a Mac with Apple silicon there is no Docker to set up:

```bash
curl -fsSLO https://github.com/acorndrop/acorndrop/releases/latest/download/install.sh && sh install.sh
```

It brings everything it runs, each part checked against a known hash, keeps it all in
`~/Library/Application Support/Acorndrop`, starts when you log in, and opens its page, which only
this Mac can reach and so asks for no code. Its first screen shows Documents, Desktop and Pictures with what each comes to, all on: switch one off, add any
other folder with "Add a folder", and press "Protect these". Then it gives you your key to write down. When the page first opens, macOS may ask whether Acorndrop may read each folder. `sh install.sh --remove` takes the programs away and leaves what was kept.

### More than one machine

Install it on each, and on the second choose "Lost your computer, or already have your twelve words?" and give the key of the first. Machines
that hold the same key are yours: each finds the others by itself, from behind any router, and any of them
shows and manages all of them.

A Mac that sleeps cannot keep its promises to others: offer room only on one that stays awake.

A Lattice node starts with it and stays on: the network's list, its payments and its
proofs are on chains it reads itself. While your own backup is short of coin it mines some,
on one processor thread at the lowest priority. Beyond that it does not mine or host apps until you turn that on.

**With an NVIDIA card**, to mine on it, use [compose.gpu.yaml](compose.gpu.yaml) too.
Experimental: it has not run on a real card yet.

## Back up

1. **Look at what was found** and what it comes to. Leave out what you could get again, add what is
   missing, and press *Protect these*. Nothing is sent before that.
2. **Write your key on paper**: twelve words, as a wallet's are. It is the only way back if the
   machine is lost, and everything else comes from it: your coin, your key at each keeper, and your
   other machines. The same words in a Lattice wallet show what each machine earned.

The first backup then starts by itself, and from then on it is daily. What it costs, the machine earns.

The box hires keepers from a public list, pays each ten days ahead, or as long as you choose, and asks each about
once a day to show pieces it cannot foresee. One that fails is let go, asked for its proof on
the chain for all to see, and replaced, and the lost pieces are made again. It takes at
least 3 keepers to begin; with 25, 15 can vanish and nothing is lost, once each has its piece of every file. The page
counts more carefully: a file just sent may have reached fewer, so with 25 it says 7.

Add a line for `/disk` to keep a copy at home too. **Do that while the network is
young.** The page says **Your backups are safe** once the network has a fresh copy that
was checked and as many machines can fail as with all it is meant for (25 unless you choose another number). Until
then it says only how many can. A disk at home alone does not count, as it burns down with the house.

**Never expose port 8088.** Boxes connect straight to each other, encrypted, with
[iroh](https://www.iroh.computer). Where two routers will not allow that, the
encrypted traffic passes through iroh's free public relays, which are slower and
come with no promise. If you have an address of your own that anyone can reach,
publish port 8089 and give it under *Settings*, *Earnings*: it goes on the public list.

| Every | It |
|---|---|
| hour | asks each keeper whose turn it is (about once a day, or sooner if it promised so) for 100 pieces at random, then, about once a week, pays it as far ahead as you chose (ten days, if you did not) |
| day | backs up each app: a folder in your apps' folder, or a Docker volume |
| week | checks the backup is whole; of a disk, reads an eighth back |
| month | restores a few files as practice |

**Fire drill.** Press it once your first backup is done, and after any big change.
It acts as if this box were gone: you type the key from your paper, and it finds the
keepers and gets everything back with nothing else, opens the SQLite databases, and says how long it
took and what was missing. Then it deletes what it got. It needs free room for your
largest app, and can take hours.

**Databases.** SQLite databases are copied safely while in use. PostgreSQL and
MySQL ones are not copied: the app must write a dump beside them each day. The
page says which app has none.

**Leave out what you can get again.** Under each app, *Choose folders…* shows what
its folders weigh. You pay for films, downloads and
camera footage for as long as they are there; an app's settings and your own files are what matter.

**Alerts.** On a Mac, trouble opens a window that stays until you answer it. To hear
of it on a phone, or from a server, go to **Settings** and give an [ntfy](https://ntfy.sh) address, or a
webhook such as Home Assistant's, which gets `{"title", "message", "ok"}` as JSON.
Damage, too few keepers or too little coin is told at once; keepers that do not answer,
after a day. **A box that has died cannot say so**: nobody tells you yet.

**Get files back.** Type a part of its name. It is looked for in every backup, also those
from before you deleted it. Pick the date, press *Get it back*, and say where it should
go; from a phone or another computer it is downloaded. Nothing you have is replaced. You can
also look through a backup folder by folder, and get a whole folder back.

**If the machine is lost.** Install Acorndrop on a new one, choose *Lost your computer, or already have your twelve words?*, type
the key, and go on, or choose *Take the place of* the lost one if others of your machines still run.
It looks for your earlier backup by itself, and the page says when it is found, how recent it is and
what is in it. Press *Look through it* to get files back at once, and *Protect these* to go on from it. Your pieces can be
read for as long as your keepers promised after your credit ends: 14 days or more, unless you accepted less. *Get this whole folder* puts an app in a new folder under `restore`
in the data folder of the machine, and never touches what is there. The files belong to root, or
to the user who owned them, so move them into place with `sudo`, with the app stopped.

**Old backups.** Keepers delete nothing on request, so a thief with your box cannot wipe
your backup. It also means it only grows for now. On a disk, press *Delete old backups*.

## Earn

Under *Share space*, say how much room you give. The price, in coin for a TB for each block (a minute), is the usual one; change it under
*Settings*, *Earnings*, where the page shows what it comes to in a month. You go on the
public list, and other machines store encrypted pieces with you. What you earn goes to the
same coin address your own backup is paid from.

**A name is burned for, not claimed.** Owners draw their keepers by chance, by how much
[kindling](https://kindling.build) each has burned. One that burned none is never hired.
Your machine gets kindling when it mines, and you burn it under *Earnings*.

**It is a promise.** Keep the box on. An owner can ask on the chain for any piece you
signed for, and you have as long to show it as you chose, a day unless you change it; the box does so by itself. One never shown is
there for everyone to see, and what you burned is then worth nothing.

## Power

Set the cheap hours, or let Home Assistant decide. In its `configuration.yaml`:

```yaml
rest_command:
  acorndrop_power:
    url: http://BOX:8088/api/power/switch
    method: post
    content_type: application/json
    headers: { authorization: "Bearer TOKEN" }
    payload: '{"on": {{ on | tojson }}}'
```

Call it at least every hour, such as every 15 minutes with
`on: "{{ states('sensor.price') | float < 0.05 }}"`. If it goes quiet, the
timetable rules. Mining and backup checks obey it; new backups and Hearth do not.

Mining uses the lowest processor priority. **On a graphics card it does not make
way for other apps**: use the hours or the switch.

## Develop

To run your own build: `docker build -t mine .`, and put `mine` as the image in the
Compose file.

`npm test` needs Node 22, `restic` and `rest-server`. `node test/container.mjs
<image>` needs Docker. `test/chain.mjs` and `test/boxes.mjs` run the network on private chains,
and `test/apart.mjs` runs it between two machines.

Why it is built this way: [DESIGN.md](DESIGN.md).
