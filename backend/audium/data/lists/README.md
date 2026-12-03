# Lists for "Charts & Klassiker"

Every `*.json` file here becomes a playlist on the Discover page once the library has enough of
its entries (`analysis/charts.py`). Entries the library does not have stay in the playlist,
greyed out at their place. The files ship with the image; audium fetches nothing at run time.

```json
{
  "id": "grammy-record-of-the-year",
  "name": "Grammy: Aufnahme des Jahres",
  "name_en": "Grammy: Record of the Year",
  "description": "Alle Gewinner seit 1959.",
  "description_en": "Every winner since 1959.",
  "source": "Wikidata",
  "license": "CC0 1.0",
  "url": "https://www.wikidata.org/wiki/Q843219",
  "min_found": 15,
  "entries": [
    {"artist": "Bobby Darin", "title": "Mack the Knife", "mbid": null, "note": "1960"}
  ]
}
```

- `id`: lower case, digits and dashes; the playlist key is `chart:<id>`. Do not rename it, or the
  playlist comes back as a new one (and the tracks the admin took out of it are forgotten).
- `entries` in playlist order. `mbid` is the MusicBrainz recording id, if known: it matches
  exactly; otherwise artist and title are compared, ignoring case, accents, "(Remastered)", "- Remix",
  "- Live", "feat. ..." and the like. `note` is shown next to the track (year, place, ...).
- `min_found` (optional): how many entries the library needs before the playlist appears.
  Default: 20 % of the list, at least 10.
- Only data that may be shared: `source`, `license` and `url` say where a list comes from
  (`pages`: all source pages, when a list is built from several).

## Lists from a playlist export

A playlist exported as CSV (Exportify and similar, with "Track Name" and "Artist Name(s)"
columns) becomes a list file with

```bash
docker compose -f docker-compose.dev.yml run --rm dev python -m audium.devtools.import_list_csv \
    .import/playlist.csv --id mix-rock-90s --name "Rock der 90er" --name-en "90s Rock"
```

Only artist and title are kept, without repeats. Put the CSV into `backend/.import/` (ignored by
git, as exports contain account names) and pass `.import/playlist.csv`.

## Generated lists

The number-one hits per country (decades; Germany also per year: `nr1-<country>-<decade>s`,
`nr1-de-<year>`), the Grammy winners and the Eurovision winners are built from Wikipedia by

```bash
docker compose -f docker-compose.dev.yml run --rm dev python -m audium.devtools.fetch_lists
docker compose -f docker-compose.dev.yml run --rm dev python -m audium.devtools.fetch_lists --only de uk
```

The script overwrites the files it builds and leaves all others alone. Look at the diff before a
commit: Wikipedia articles change, and a table that changed its layout shows up as a list that
shrank or vanished.
