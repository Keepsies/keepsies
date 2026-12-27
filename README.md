# Keepsies

Your backups live at your friends' homes, and theirs live at yours. Keepsies is one
box at home that:

- **backs up your apps to friends' homes**, encrypted, and keeps theirs;
- runs a [Lattice](https://lattice.build) node;
- if you turn them on, mines with spare power when it is cheap, and hosts other
  people's apps for coin through [Hearth](https://hearthnet.io).

With three well-known apps it does most of what iCloud does:
[In place of iCloud](everyday/README.md).

**Status:** new, and tested only by its makers. Do not let it be your only backup yet.

## Install

You need Docker on a Linux machine: a mini PC, a NAS or a Raspberry Pi will do.

1. Paste [compose.yaml](compose.yaml) into Portainer or Dockge, or into a new folder.
   **Change one line**: the folder that holds your apps' data. Apps that use Docker
   volumes are found by themselves. Keepsies only reads them.
2. Start it, and open port 8088 of that machine. The code it asks for is in the
   container's log:

   ```bash
   docker compose up -d && sleep 5 && docker compose logs | grep "Setup code"
   ```

No domain, no VPN, no forwarded port.

A Lattice node starts with it and stays on. It does not mine or host anything until
you turn that on, and backups do not need it. To run without it, add this under
`keepsies:` in the Compose file:

```yaml
    environment:
      NODE: "off"
```

**With an NVIDIA card**, to mine on it, use [compose.gpu.yaml](compose.gpu.yaml) too.
Experimental: it has not run on a real card yet.

## Back up to a friend

1. **Make your recovery key** and write it on paper. It is the only way back if the
   box is lost.
2. **Swap invitations.** Your friend, who has Keepsies too, opens *Friends' backups*,
   gives you some space and sends you a code. Paste it under *Backup*. The two boxes
   find each other from behind any router.
3. **Look at what it will send**, leave out what you could get again, and press
   *Start*. From then on it is daily.

Do it with a second friend, or run a second box at a relative's. The page says
**Your backups are safe** only when two other homes each have a fresh copy that was
read back and checked. No friend yet? Add a line for `/disk` to start with a copy at
home.

Send a code privately: it is a password. **Never expose port 8088.**

How boxes connect: straight to each other, encrypted, with
[iroh](https://www.iroh.computer). Where two routers will not allow that, the
encrypted traffic passes through iroh's free public relays, which are slower and
come with no promise. To use a VPN or tunnel of your own instead, publish port 8089
and give its address under *Settings*.

| Every | It |
|---|---|
| day | backs up each app: a folder in your apps' folder, or a Docker volume |
| week | reads an eighth of each copy back and verifies it |
| month | restores a few files as practice |

**Fire drill.** Press it once your first backup is done, and after any big change.
It acts as if this box were gone: you type the key from your paper, and it gets
everything back from one friend, opens the SQLite databases, and says how long it
took and what was missing. Then it deletes what it got. It needs free room for your
largest app, and can take hours.

**Databases.** SQLite databases are copied safely while in use. PostgreSQL and
MySQL ones are not copied: the app must write a dump beside them each day. The
page says which app has none.

**Leave out what you can get again.** Under each app, *Choose folders…* shows what
its folders weigh. Films, downloads and camera footage would fill your friends'
disks; an app's settings and your own files are what matter.

**Alerts.** Under **Settings**, give an [ntfy](https://ntfy.sh) address, or a
webhook such as Home Assistant's, which gets `{"title", "message", "ok"}` as JSON.
Damage, a full space or a refused invitation is told at once; a friend's box that
does not answer, after a day. A box that has died cannot say so: its friends'
boxes tell them after 3 days without a backup.

**If the box is lost.** Install a new one, choose *Replacing a lost box?*, type the
key, and add a new invitation from your friend (*New invitation*, which keeps
your backup). **Restore…** puts each app in a new folder under `restore`
in its data folder, and never touches what is there. The files belong to root, or
to the user who owned them, so move them into place with `sudo`, with the app stopped.

**Old backups.** Friends' boxes refuse deletions, so a thief with your box cannot
wipe your copies. To free space, your friend allows it for a day, then you press
*Delete old backups*.

## Power

Set the cheap hours, or let Home Assistant decide. In its `configuration.yaml`:

```yaml
rest_command:
  keepsies_power:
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
<image>` needs Docker.

Why it is built this way: [DESIGN.md](DESIGN.md).
