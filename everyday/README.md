# In place of iCloud

Three well-known apps, whose data the box backs up. Not yet tried end to end
with a phone.

| iCloud | Here | On the phone |
|---|---|---|
| Photos | [Immich](https://immich.app) | Immich app. It uploads by itself, but iOS decides when an app may run in the background: open it now and then. |
| Drive | [Nextcloud](https://nextcloud.com) | Nextcloud app, also inside Files |
| Calendar, Contacts | Nextcloud | Apple's own apps: Settings, Calendar or Contacts, Accounts, CalDAV or CardDAV |
| Passwords | [Vaultwarden](https://github.com/dani-garcia/vaultwarden) | Bitwarden app, chosen under AutoFill |

**What nothing can replace.** Apple allows only iCloud to do these: a phone's
own backup over the air, Find My, Messages in iCloud, and Health sync. Back the
phone up to a Mac or PC with a cable or over Wi-Fi, and put that backup's folder
in your apps' folder to have it copied off site. The free 5 GB of iCloud is enough for Find My.

**Do not delete anything from iCloud** until it is here, backed up to the
network and to a disk of your own, and you have restored something from each.

## Set up

1. Give the machine a name with HTTPS that your phones can reach: the phone apps
   need it. With [Tailscale](https://tailscale.com) on the machine and the phones:

   ```bash
   sudo tailscale serve --bg --https=443 http://127.0.0.1:8081
   ```

   ```bash
   sudo tailscale serve --bg --https=8443 http://127.0.0.1:8082
   ```

   ```bash
   sudo tailscale serve --bg --https=10000 http://127.0.0.1:2283
   ```

2. In `files` and in `passwords`, write a `.env` with `APPS`, your apps' folder,
   `HOST` (the machine's name, such as `home.tail1234.ts.net`) and, for `files`, a
   random `DB_PASSWORD`. Then `docker compose up -d` in each.
3. Photos: follow [Immich's own guide](https://docs.immich.app/install/docker-compose)
   in a folder of its own, since each release has its own Compose file. In its `.env`:

   ```text
   UPLOAD_LOCATION=/opt/appdata/photos/library
   DB_DATA_LOCATION=/opt/appdata/photos/postgres
   ```

   Leave its database backup on (Administration, Settings, Backup). The box backs
   up that dump, and says so if it is missing or old.
4. Open the box's page. `files`, `passwords` and `photos` are listed under
   "What is backed up".
