# Configuration

All settings are environment variables with the prefix `AUDIUM_`. Defaults fit the Docker image.

## Paths

| Variable | Default | Meaning |
|---|---|---|
| `AUDIUM_DATA_DIR` | `/data` | Database, cover cache, backups. Must be writable by the container user (uid 1000). |
| `AUDIUM_MUSIC_DIR` | `/music` | Where music is mounted (read-only). Library folders must lie inside it. |
| `AUDIUM_DATABASE_URL` | `sqlite:///<data>/audium.db` | SQLAlchemy URL. Only SQLite is supported today. |

## HTTP and reverse proxy

| Variable | Default | Meaning |
|---|---|---|
| `AUDIUM_PORT` | `8080` | Listen port inside the container. |
| `AUDIUM_HOST` | `0.0.0.0` | Listen address. |
| `AUDIUM_BASE_PATH` | *(empty)* | Serve under a sub-path, e.g. `/audium`. The proxy must forward the full path (do not strip the prefix). |
| `AUDIUM_TRUSTED_PROXIES` | `127.0.0.1` | Comma-separated proxy IPs whose `X-Forwarded-For/-Proto` headers are trusted. Use `*` if only your proxy can reach the container. |
| `AUDIUM_COOKIE_SECURE` | `auto` | `auto` sets the `Secure` cookie flag when the request (as seen through the proxy) is HTTPS. `true`/`false` force it. |
| `AUDIUM_ACCESS_LOG` | `false` | Log every HTTP request. |
| `AUDIUM_SUBSONIC_ENABLED` | `true` | Serve the Subsonic API under `/rest` for third-party apps ([apps.md](apps.md)). `false` turns it off (404). With it on, admins can still switch the API off under Einstellungen > Schnittstellen; apps then get a Subsonic error. |
| `AUDIUM_APP_ORIGINS` | `tauri://localhost,http://tauri.localhost,https://tauri.localhost` | Origins of the audium apps, comma-separated. They may call `/api` from another origin (CORS), only with a bearer token, never with cookies. Empty: no app can connect. Add your own only for app development. Admins can also refuse all bearer tokens (apps and API tokens) under Einstellungen > Schnittstellen. |
| `AUDIUM_API_DB_READERS` | `1` | Database reads the API runs at the same time. SQLite reads take milliseconds, and parallel connections in one process slow each other down (measured: 1 reader 41 req/s, 4 readers 25 req/s), so the default queues them. |

## Logging

| Variable | Default | Meaning |
|---|---|---|
| `AUDIUM_LOG_LEVEL` | `info` | `debug`, `info`, `warning`, `error`. |
| `AUDIUM_LOG_FORMAT` | `json` | `json` (one JSON object per line) or `console` (human readable). |

## Accounts

| Variable | Default | Meaning |
|---|---|---|
| `AUDIUM_ADMIN_USER` / `AUDIUM_ADMIN_PASSWORD` | *(unset)* | Create this admin on first start instead of in the browser. Scans then start without waiting for the first-run dialog. Ignored once any user exists. |
| `AUDIUM_DEMO` | `false` | Read-only demo for the public ([demo.md](demo.md)): one shared account shown on the login page, every change refused, no admin. |
| `AUDIUM_DEMO_USER` / `AUDIUM_DEMO_PASSWORD` | `demo` / `demo` | The shared demo account; created or repaired at every start in demo mode. The password also works as the account's app password for Subsonic apps. |
| `AUDIUM_SESSION_TTL_DAYS` | `30` | Sessions expire after this many days without use. |
| `AUDIUM_LOGIN_MAX_ATTEMPTS` | `10` | Failed logins per username within the window before it is blocked (per IP: 3×). |
| `AUDIUM_LOGIN_WINDOW_MINUTES` | `15` | Rate-limit window. Subsonic apps (`/rest`) have their own counters with the same limits. |
| `AUDIUM_SECRET_KEY` | *(unset)* | Key (any passphrase) that encrypts the app passwords of Subsonic apps. Unset: a random key is created in `<data>/secret.key` on first start. |

**First start without `AUDIUM_ADMIN_*`:** open audium in a browser and create the admin account. This works for 30 minutes after the start; after that, restart the container to get another 30 minutes. Whoever opens a new instance first becomes its admin, so if it can be reached from the internet, switch on port forwarding after the setup or set `AUDIUM_ADMIN_*`.

**First-run dialog:** an admin then gets a short dialog: which folders to use (with a trial scan that shows what audium finds), the analysis, connections to the outside and apps. Scans and the analysis wait for it, unless `AUDIUM_ADMIN_*` or `AUDIUM_LIBRARY_ROOTS` are set. Admins can open it again under Einstellungen > Musikordner.

**Starting over:** Einstellungen > Zurücksetzen (admins, with their password) empties the library, the analysis, playlists, favourites, history, auto-playlists, server settings and jobs, and logs everyone out (apps and API tokens too). The music files are not touched, cover files stay in `/data/covers` for the next scan. The accounts can stay (with their own settings and Subsonic app passwords); without them only the admin from `AUDIUM_ADMIN_*` remains, otherwise the first admin is created in the browser again (30 minutes from the reset). Then the first-run dialog opens as on a new installation.

**Locked out?** `docker exec -it audium audium admin reset-password <username>` prints a new password.

**Backups:** back up `secret.key` together with `audium.db` (both are in `/data`). Without the key, the app passwords in the database cannot be read any more; Subsonic apps then need new ones (Einstellungen → Apps verbinden), nothing else is lost. The same applies when `AUDIUM_SECRET_KEY` changes.

## Library and scanner

| Variable | Default | Meaning |
|---|---|---|
| `AUDIUM_LIBRARY_ROOTS` | *(unset)* | Comma-separated library folders to add on first start, without waiting for the first-run dialog. Default: every top-level folder of `/music` (or `/music` itself if it has no sub-folders), chosen in the dialog. Manage them later in the admin UI. |
| `AUDIUM_SCAN_ON_START` | `true` | Run an incremental scan when the container starts (once the first-run dialog is done). |
| `AUDIUM_SCAN_INTERVAL_MINUTES` | `360` | Periodic incremental scan; `0` disables it. An unchanged library costs one `stat()` per file. |
| `AUDIUM_SCAN_WORKERS` | `4` | Parallel tag-reader processes (and cover threads). Raise for network shares with high latency, lower on a Raspberry Pi with little RAM. |
| `AUDIUM_MISSING_GRACE_DAYS` | `7` | Tracks whose files disappeared are hidden immediately and deleted from the database after this many days. Playlists and favorites survive a temporarily missing file. |
| `AUDIUM_IGNORED_ARTICLES` | `The El La Los Las Le Les Os As O A` | Leading words ignored when sorting artists ("The Beatles" sorts under B). |

## Audio analysis and auto-playlists

| Variable | Default | Meaning |
|---|---|---|
| `AUDIUM_ANALYSIS_ENABLED` | `true` | Analyse audio (tempo, key, energy, ...) with Essentia in the background. Tag-based auto-playlists (genre, decade) work without it. |
| `AUDIUM_ANALYSIS_WORKERS` | `1` | Parallel analysis processes, one CPU core each (TensorFlow is limited to one thread per process). They run at the lowest CPU priority (nice 19); 1 is gentle, 4 analyses about 100 tracks a minute on a typical desktop CPU (without style detection; with it roughly half). Admins can override it, pause the analysis or limit it to a time window (server time, see `TZ`) under Einstellungen > Audioanalyse > Rechenleistung, without a restart. |
| `AUDIUM_ANALYSIS_DOWNLOAD_MODELS` | `true` | Download the pre-trained style and fingerprint models (~20 MB) into `/data/models` on first use. With it on, admins can still switch the download off under Einstellungen > Schnittstellen. |

Analysis needs Essentia, which exists for **x86_64 only**. On arm64 (Raspberry Pi, many NAS) audium runs without it and says so in the admin settings; genre and decade playlists, smart playlists over tags and the radio (by genre/year) still work.

**Style detection and audio fingerprints (x86_64):** the image contains Essentia with TensorFlow. On first analysis audium downloads Essentia's Discogs-EffNet model and its 400-style classifier from essentia.upf.edu (three files, checked against fixed SHA-256 sums; no user data is sent). Per track it then stores a sound fingerprint, which "similar tracks" and radio use instead of the handful of descriptors, and the detected styles ("Deep House", "Shoegaze"). Styles map to genres; tracks **without genre tags** get detected genres (smoothed with their album), tags always win. Styles with at least 25 tracks become auto-playlist suggestions, and rules can filter by style. Tracks analysed before the models were there are analysed again in the background. The analysis takes about 4–6 s per track with one worker.

To avoid the download, set `AUDIUM_ANALYSIS_DOWNLOAD_MODELS=false` and put `discogs-effnet-bs64-1.pb`, `genre_discogs400-discogs-effnet-1.pb` and `genre_discogs400-discogs-effnet-1.json` into `/data/models` yourself. The models are licensed **CC BY-NC-SA 4.0 (non-commercial use only)**, which is why audium does not ship them; for a private server that is fine. Build an image without TensorFlow (~300 MB smaller, descriptors only) in a clone of the repository with `docker compose -f docker-compose.yml -f docker-compose.build.yml build --build-arg AUDIUM_ML=0`, then start it with the same two `-f` options and `up -d`.

**Mood models (optional, experimental):** download Essentia's MusiCNN mood classifiers yourself (`mood_happy-msd-musicnn-1.pb`, `mood_sad-...`, `mood_aggressive-...`, `mood_relaxed-...` plus their `.json` files) into `/data/models`. Same licence.

New auto-playlists appear as **suggestions** that only the admin sees (Entdecken → Vorschläge) until they are published.

**Genre playlists need variety.** A genre gets a playlist of its own only with at least 30 tracks, at least 5 artists, and no artist holding more than 40 % of its tracks. A smaller or one-artist genre counts for the genre above it instead: Krautrock for Rock, Shoegaze for Indie (and Indie, if too small itself, for Rock). Finer tag names are placed by the style table of the sound recognition and by the words in their name. In genre and broad-genre playlists one artist fills at most a tenth of the list (at least 5 tracks). The admin changes both limits under Einstellungen > Auto-Playlists.

In Entdecken the admin can switch the source to **Nur Klangerkennung**: suggestions then come only from the sound recognition, as detected styles plus "Klang-Mixe" (k-means over the sound fingerprints, named after their most common styles). Genre, decade, the moods of the analysis ("Stimmungen") and the feature mixes are no longer suggested; published playlists and own rule playlists stay. Switching back to **Alle Quellen** restores them on the next generation.

### Radio and mix sources

Under Einstellungen > Radio & Mixe the admin decides, for the whole server, what radio stations, "Ähnliche Titel" and the Subsonic apps (similar songs and artists) are made from. Each source has a switch and a weight (1–100): sound fingerprints, audio features, genre & year, similar artists from ListenBrainz, and each listener's own taste (favourite tracks, albums and artists and what they play often move up among the tracks the other sources found; it adds no tracks of its own). Every switched-on source ranks its own candidates; a track scores the weight of each source times how high it ranks there, so tracks several sources agree on come first. At least one source stays on; if none of them finds anything (e.g. only "Klang" on, but no analysis yet), genre & year stand in. Switching "Klang" or "Audio-Merkmale" off also stops the sound mixes or the feature mixes among the auto-playlist suggestions.

**Similar artists (ListenBrainz), off by default:** when switched on, the scan worker asks labs.api.listenbrainz.org which artists listeners play together with each artist of the library, by its MusicBrainz id. Artists without an id in their tags are looked up by name at musicbrainz.org first (exact matches only). This sends artist names and MusicBrainz ids, never what the users listen to. About one request per second, artists with the most tracks first; answers are refreshed after 90 days, failed requests retried after a day. Only artists that are in the library are kept.

**Artist genres and country (MusicBrainz), off by default:** under Einstellungen > Schnittstellen > "MusicBrainz: Genres der Künstler" an admin lets audium ask musicbrainz.org for the genres and the country of origin of each artist of the library (`artist/<mbid>?inc=genres+url-rels`; the server setting `musicbrainz_artists`, there is no environment variable). It sends the artist's MusicBrainz id; for an artist without an id in its tags, the id of an earlier lookup is used, else the name is looked up once (exact matches only, the one case where a name goes out). Nothing about the users is sent. The scan worker does it in the background with its own User-Agent, one request per second, artists with the most tracks first, also for new artists as they appear. The genres are stored per artist with their votes ("Indie Rock" 12); the artist page shows the top three, as a link to the genre page when audium has one. An artist without genres at MusicBrainz, or without a sure match, simply has none: nothing is guessed. Answers are refreshed after 90 days, failed requests retried after a day. The genres of the tags and the detected genres of the tracks are not touched. The data are MusicBrainz' additional data (CC BY-NC-SA), fine for private use. Switching it off stops the requests and keeps what was fetched.

The same request returns the artist's country of origin, stored as a two-letter code (`artists.country`). MusicBrainz gives it as `country`, else as the `area` of the artist: a country's own code, or the country part of a region's code (England "GB-ENG" is "GB"); an artist whose area is only a city has no country, and audium makes no further request to find one. "Worldwide", "Europe" and "unknown" are no country. The artist page says "aus Schweden" / "from Sweden" (the name in the user's language), and the "…" menu of an artist has "Info" with the country, where it comes from and, when it is missing, why (switch off, not asked yet, no MusicBrainz id or sure match, MusicBrainz knows none) and the genres. **An admin can set or correct the country by hand** there (API: `PUT /api/v1/artists/{id}/country` with `{"country": "SE"}`; `null` takes it back). A country set by hand is never overwritten by the lookup, also not by the refresh after 90 days, and works for artists without a MusicBrainz id; taking it back asks MusicBrainz again. Updating from a version without the country asks every artist once more (one request each, as above); nothing is shown or sent while the switch is off.

**Popularity of tracks (ListenBrainz), same switch as the similar artists:** while it is on, the scan worker also asks api.listenbrainz.org how often each track is played worldwide and by how many listeners (`POST /1/popularity/recording`, up to 50 recording ids per request; for tracks without a recording id `GET /1/popularity/top-recordings-for-artist/<artist id>`, matched by title like the charts, only for artists with a MusicBrainz id). Only MusicBrainz ids go out, never a name or anything the users listen to. Tracks that do not match surely get no value; nothing is guessed. Stored in the table `track_popularity` (plays, listeners, when asked) for functions built on it (top songs, quiz, radio, mixes); a value 0-100 is derived on a logarithmic scale, worldwide and within the artist. It runs in the background, never at a page view, about one request per second; answers are refreshed after 30 days. A failed request (network, HTTP 429) ends the run without marking any track; the next step waits for the server's Retry-After, else 10 minutes. A track with a "live", "remix", "acoustic" or similar addition only takes the value of a recording with the same addition, never the studio version's. Einstellungen > Radio & Mixe shows "Beliebtheit für 82 % der Titel bekannt". Coverage depends on the tags: libraries tagged with MusicBrainz Picard have the recording ids.

**Country of origin from ListenBrainz, off by default:** under Einstellungen > Schnittstellen > "ListenBrainz: Herkunftsland der Künstler" an admin lets audium ask labs.api.listenbrainz.org for the country of the artists MusicBrainz names none for (the server setting `listenbrainz_country`, no environment variable). It is a connection of its own: it works with or without the MusicBrainz connection and the similar artists above. The endpoint `artist-country-code-from-artist-mbid` answers with the ISO code (`country_code`, "SE") of the artist's MusicBrainz area, and it resolves a city or a region to its country, which the artist answer of MusicBrainz does not (see above). Only MusicBrainz ids go out, in one request for up to 50 artists; the id comes from the tags or from an earlier lookup of the MusicBrainz job. An artist without an id is never asked, and a name is never sent. The order of the sources: a country set by hand always wins, then MusicBrainz, then ListenBrainz; this one only fills where no country is known, and the MusicBrainz answer replaces it as soon as it names one (`artists.country_source` is "listenbrainz" meanwhile; the info dialog says "laut ListenBrainz"). Answers, "none" included, are remembered per artist (`artists.country_asked_at`) and asked again after 90 days, a failed request after a day. Switching it off stops the requests and keeps what was fetched.

**Music from a country (automatic playlists):** with the countries of the artists known, Entdecken > Länder > a country has the playlist "Musik aus Schweden" / "Music from Sweden" (key `country:se`, generator `country`) besides the charts, and a country without charts but with artists gets a tile. It holds the tracks of the artists from that country, only where the artist is a main artist, not a guest ("feat."); one artist fills at most a tenth of the places (at least five), the order is mixed, up to 300 tracks. A country with fewer than 20 tracks in its playlist has none. It is published for everyone at once, with no step for the admin, and follows the countries: it is made anew with the other automatic playlists, at the end of a run of the lookups above and when an admin sets or takes back a country, and it goes when its country no longer has enough tracks. Without a country of any artist (the lookups off and none set by hand) there is none, and the page of a country tells admins how it comes to be.

**Artist pictures (Wikidata and Wikimedia Commons), off by default:** under Einstellungen > Schnittstellen > "Wikimedia Commons: Bilder der Künstler" an admin lets audium fetch the picture of an artist from Wikimedia Commons (the server settings `wikimedia_images` and `wikimedia_images_auto`, no environment variables). It works only together with the MusicBrainz connection above: each of the two is a connection of its own and can be switched off on its own. audium never searches pictures by name. It first makes the artist certain: with a MusicBrainz id in the tags that is done; without one, the name is looked up at MusicBrainz and taken only if exactly one artist of exactly that name exists whose release groups contain two of the library's album titles (or the one it has). Namesakes the albums do not tell apart, and artists without an album of their own, get no picture. Then MusicBrainz names the artist's Wikidata item (the same answer as genres and country, which is why updating asks every artist once more), Wikidata names the picture (property P18), and Commons gives the file with its author and licence. Only a JPEG, PNG or WebP of at least 300 pixels on its short side under CC BY, CC BY-SA, CC0 or public domain is taken; it is fetched only from upload.wikimedia.org at 1000 pixels wide at most and cut square (a portrait from near the top, a landscape in the middle). Only MusicBrainz ids, Wikidata item numbers and file names go out (and, for the one case above, an artist name), nothing about the users; about one request per second with audium's User-Agent. Nothing sure: the artist has "none" and the album cover stays.

The lookup starts when an admin presses "Suchen" there, or by itself for new artists while "Für neue Künstler automatisch" is on; "Alle neu prüfen" asks the artists without a sure picture again too. Progress shows on that page and as a job in the settings. The result is kept per artist (`artist_images`): "none" is asked again after about six months, a failed request the next day, and an artist whose MusicBrainz id in the tags changed at once. What an artist shows, first match wins: a picture an admin uploaded, `artist.jpg` in the artist folder, the picture from Wikimedia, and, if the viewer wants it (Einstellungen > Darstellung), the cover of the newest album. The pictures live in `data/covers` (part of a backup of `data`); the music folder is never written to. The picture's author and licence are shown on the artist page ("Foto: Jane Doe, CC BY-SA 4.0, Wikimedia Commons", linked) and sent to Subsonic apps in the `biography` of `getArtistInfo2`, whose `coverArt` carries the picture itself.

**Artist pictures by hand (admins):** the "…" menu of an artist has "Künstlerbild" for admins only (API, admin only: `GET|POST|DELETE /api/v1/artists/{id}/image`, `POST .../image/search`). "Bild hochladen" takes a JPEG, PNG or WebP up to 10 MB; it comes before everything else and the lookup never replaces it. "Entfernen" (asks first) removes the picture and locks the artist: nothing is looked up for it any more, also not by "Alle neu prüfen", and an `artist.jpg` in the music folder, which is never deleted, is not shown; the album cover shows again. A new upload or "Wieder automatisch suchen" lifts the lock.

**Album covers set by hand (admins):** an admin can upload an album's cover or look for one online (API: `POST /api/v1/albums/{id}/cover`, `POST .../cover/search`, `PUT .../cover/online`, `DELETE .../cover`). Such a cover comes before the folder image and the embedded covers and stays through every rescan; removing it brings the scanned cover back. The image is kept in `data/covers`; the music files are never changed. The online search runs only when the admin asks for it: it sends the album title, the album artist and the album's MusicBrainz release id (if its tags have one) to musicbrainz.org and fetches the front cover from coverartarchive.org, nothing about the users. Covers found online are not licence-free; on a public instance, keep that in mind.

"Keine großen Tempo-Sprünge" (on by default) orders each batch of a station so that, of the next four tracks in line, the one closest in BPM to the previous comes first; half and double time count as close. The genre & year source needs a shared genre (tagged or detected) or the same artist; the year only orders among those, never on its own.

A track skipped within its first 30 seconds of a radio station ranks lower for that user in later stations like it: the same station fully, stations of the same artists less, artists ListenBrainz calls similar a little. Skips fade over two months and are deleted after six. Shuffle, playlists and "Ähnliche Titel" are not affected.

Why a track is in a station or an auto-playlist ("Klingt ähnlich 70 % · Genre: Rock, 1994 30 %") is shown to admins only, in the column next to the title.

### Why one library folder per mount

Mount each share as its own folder below `/music` (`/music/nas`, `/music/usb`). If a share is not mounted when a scan runs, its folder is empty: audium marks that library folder **offline** and keeps all its tracks, instead of treating the music as deleted.

## Reverse proxy notes

Complete examples for Caddy, nginx and Traefik, and why HTTPS matters for installing the app: [reverse-proxy.md](reverse-proxy.md).

- Live updates use Server-Sent Events on `/api/v1/events` (a long-lived HTTP response). audium sends `X-Accel-Buffering: no`, which nginx honours; with other proxies, disable response buffering for that path and allow idle connections of at least 30 s (audium sends a keep-alive every 15 s).
- Streaming uses HTTP Range requests; the proxy must pass the `Range` header through (nginx and Caddy do by default).
