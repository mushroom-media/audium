# Public demo instance

`AUDIUM_DEMO=true` turns audium into a read-only demo for visitors of a website: they log in with one click, browse, search and listen, and cannot change anything. This page explains what demo mode does and how to run it safely on a small VPS.

**Only use music you may share publicly**: Creative Commons (check that the licence allows streaming, and credit the artists as it asks) or public domain. Never mount your own collection into a public demo.

## What demo mode does

- **One shared account.** At every start audium creates (or repairs) the plain user `AUDIUM_DEMO_USER` with the password `AUDIUM_DEMO_PASSWORD` (default `demo` / `demo`). The login page shows both and a "Try the demo" button. The same password also works as an app password, so visitors can try Subsonic apps (Symfonium, Amperfy, …).
- **No admin.** Admins cannot log in, their sessions and API tokens are dropped at start, and admin requests are refused. The setup wizard never opens (scans start on their own), `AUDIUM_ADMIN_*` is ignored, and `audium admin create-user|reset-password` refuse to run.
- **Every write is refused.** The web API lets through only reads (GET), login, logout and rule previews; everything else gets `403` with `{"error": {"code": "demo", "message": "not possible in the demo"}}`, which the web UI shows translated. The check sits in front of all endpoints (deny by default), so an endpoint added later is blocked too. The Subsonic API allows reads, streams and downloads; `star`, `unstar`, `setRating`, `createPlaylist`, `updatePlaylist`, `deletePlaylist` and `startScan` fail with error 50 ("not authorized").
- **Plays are not stored.** Play reports, radio skips and "don't like" (web) and `scrobble`/`savePlayQueue` (Subsonic) are answered with "ok" and dropped, so playback works normally but no history builds up.
- **No remote control.** All visitors share the account, so players are not registered as devices and cannot control each other.
- **The web UI** shows a small "Demo" badge, hides the controls that would change something (new playlist, favorites, add to playlist, account, app passwords, devices), and keeps theme and language changes in the browser tab.

What visitors still cause: a session row per login, failed-login counters, and the bookkeeping of last use. A nightly reset (below) clears them.

## Prepare the music and the data snapshot

Run this once on any machine with Docker. It scans and analyses the demo music and keeps the result as a snapshot that the server is reset to every night.

```bash
mkdir -p audium-demo/{music,seed} && cd audium-demo
# put the CC / public-domain music into ./music (one folder per artist or album is fine)
sudo chown -R 1000:1000 seed
docker run --rm -d --name audium-seed \
  -v "$PWD/seed:/data" -v "$PWD/music:/music/demo:ro" \
  -e AUDIUM_DEMO=true -e AUDIUM_LIBRARY_ROOTS=/music/demo \
  ghcr.io/mushroom-media/audium:0.2
docker logs -f audium-seed      # wait until the scan and the audio analysis are done
docker stop audium-seed
```

`seed/` now holds `audium.db`, `secret.key` and the cover cache. Copy `music/` and `seed/` to the server.

## Hardened compose file

```yaml
# docker-compose.yml on the demo server
services:
  audium:
    image: ghcr.io/mushroom-media/audium:0.2
    container_name: audium-demo
    restart: unless-stopped
    # Only the reverse proxy on this host reaches it; never publish the port to the internet.
    ports:
      - "127.0.0.1:8091:8080"
    volumes:
      - ./data:/data                      # reset from ./seed every night
      - ./music:/music/demo:ro            # CC / public-domain music only, read-only
    environment:
      TZ: Europe/Berlin
      AUDIUM_DEMO: "true"
      AUDIUM_DEMO_USER: demo
      AUDIUM_DEMO_PASSWORD: demo
      AUDIUM_LIBRARY_ROOTS: /music/demo
      AUDIUM_TRUSTED_PROXIES: 172.16.0.0/12  # the proxy below, as the container sees it (see notes)
      AUDIUM_SCAN_INTERVAL_MINUTES: "0"   # the music does not change
      AUDIUM_MAX_TRANSCODES: "2"          # parallel ffmpeg processes
      AUDIUM_LOGIN_MAX_ATTEMPTS: "30"     # many visitors share one username
    read_only: true                       # only /data and /tmp are writable
    tmpfs:
      - /tmp:size=256m
    cap_drop: [ALL]
    security_opt:
      - no-new-privileges:true
    mem_limit: 1g
    cpus: 1.5
    pids_limit: 256
    ulimits:
      nofile: { soft: 4096, hard: 4096 }
```

Notes:

- `read_only: true` keeps the image itself unchangeable; audium writes only to `/data` (database, covers, analysis models) and `/tmp`. If a new version needs another writable path, the log says which, and it gets a `tmpfs` entry.
- Turn the analysis off (`AUDIUM_ANALYSIS_ENABLED: "false"`) if the snapshot already contains it and the VPS is small; it only runs for new tracks anyway.
- A proxy on the host reaches the container through Docker's bridge (for example `172.18.0.1`), not `127.0.0.1`, so that is the address to trust. Without it audium sees every visitor with the bridge address (one shared login limit) and plain HTTP (no `Secure` flag on the cookie). Check under Settings > Sessions: your own IP must show up there. Have the proxy overwrite `X-Forwarded-For` (`proxy_set_header X-Forwarded-For $remote_addr;`) instead of appending to it.
- In demo mode wrong passwords do not lock the shared username, since anyone could shut the demo for everyone with them. The per-IP limit (3× the value) still applies; the proxy limits below do the real work. Each visitor sees only their own session, not the others' IP addresses.
- Add the security headers (HSTS, `Content-Security-Policy`, `X-Frame-Options`, ...) in the proxy; audium writes two inline scripts, one into the app page and one into the "audium startet …" page shown while it starts (migrations), and `script-src` must allow both `sha256-…` hashes. The browser console names a missing one; the start page also needs `style-src 'unsafe-inline'`.

## Reverse proxy with HTTPS and rate limits

nginx has rate limiting built in. Put this in the `http` block and the site:

```nginx
limit_req_zone  $binary_remote_addr zone=audium_api:10m   rate=20r/s;
limit_req_zone  $binary_remote_addr zone=audium_login:10m rate=10r/m;
limit_conn_zone $binary_remote_addr zone=audium_conn:10m;

server {
    listen 443 ssl;
    http2 on;
    server_name demo.example.org;
    ssl_certificate     /etc/letsencrypt/live/demo.example.org/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/demo.example.org/privkey.pem;

    client_max_body_size 64k;      # the demo accepts no uploads
    limit_conn audium_conn 20;     # streams, covers, live updates per IP

    location = /api/v1/auth/login {
        limit_req zone=audium_login burst=5 nodelay;
        proxy_pass http://127.0.0.1:8091;
        include /etc/nginx/audium_proxy.conf;
    }
    location / {
        limit_req zone=audium_api burst=60 nodelay;
        proxy_pass http://127.0.0.1:8091;
        include /etc/nginx/audium_proxy.conf;
    }
}
server {
    listen 80;
    server_name demo.example.org;
    return 301 https://$host$request_uri;
}
```

`/etc/nginx/audium_proxy.conf` holds the usual headers from [reverse-proxy.md](reverse-proxy.md) (`X-Forwarded-For`, `X-Forwarded-Proto`, no buffering for `/api/v1/events` and streams), but with `proxy_set_header X-Forwarded-For $remote_addr;` (overwrite, see above). With Caddy, rate limiting needs the `caddy-ratelimit` plugin; a firewall rule that allows only 80/443 is wise either way.

## Nightly reset

Every night, stop the container, put the snapshot back and start it again. That drops all sessions and counters; the demo account is repaired at start.

```bash
# /etc/cron.d/audium-demo (as root)
30 4 * * * root cd /srv/audium-demo && docker compose stop -t 20 audium && rsync -a --delete seed/ data/ && docker compose up -d
```

For updates, add `docker compose pull -q` before `up -d`. Database migrations run on the copied snapshot at every start; after a new minor version, make a fresh snapshot with the new image once, so the reset does not migrate every night.

## Checklist

- Music: CC licences that allow streaming, or public domain; credits on the website.
- Port bound to `127.0.0.1`, HTTPS in front, rate limits on.
- `AUDIUM_DEMO=true` in the compose file; the login page shows the demo box.
- Try a write (e.g. a favorite): the UI says "not possible in the demo".
- Cron job for the nightly reset in place.
