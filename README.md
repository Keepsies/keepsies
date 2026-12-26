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

On a Linux machine with Docker, in a clone of this repository:

```bash
cp .env.example .env
```

Set your time zone and folders in `.env`, then:

```bash
docker compose up -d
```

```bash
docker compose logs keepsies | grep "Setup code"
```

Open port 8088 of that machine in a browser and enter the code. With an NVIDIA
card, use `docker compose -f compose.yaml -f compose.gpu.yaml up -d`
(experimental: it has not run on a real card yet).

## Back up to friends

1. **Backup**: make your recovery key and **write it on paper**. It is the only way
   back if the box is lost.
2. A friend with their own box opens **Friends' backups**, gives you some space, and
   sends you the invitation. Do the same for them.
3. Paste it under **Backup**. Do this with two friends.

The page says **Your backups are safe** only when two other homes each have a
fresh copy that was read back and checked.

Friends' boxes must reach your port 8089: over a VPN you share, such as
Tailscale, or a tunnel. Put that address under **Settings**. **Never expose port
8088.** Over plain HTTP, use a VPN: the invitation's password would otherwise be
readable on the way. The backups are encrypted either way.

| Every | It |
|---|---|
| day | backs up each folder in `APPS`, as one app each |
| week | reads an eighth of each copy back and verifies it |
| month | restores a few files as practice |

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
your backup). **Restore…** puts each app in a new folder under `restore` in
`DATA`, and never touches what is there.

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

To run your own build: `docker build -t mine .`, then `IMAGE=mine` in `.env`.

`npm test` needs Node 22, `restic` and `rest-server`. `node test/container.mjs
<image>` needs Docker.

Why it is built this way: [DESIGN.md](DESIGN.md).
