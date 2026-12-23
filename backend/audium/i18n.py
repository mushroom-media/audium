"""Texts audium writes itself (playlist names, reasons, labels, job messages), in German or English.

Like the web UI (frontend/src/lib/i18n.svelte.ts), the German text is the key: tr("en", "Oft gehört")
looks it up in EN, tr("de", ...) returns it as it is. Placeholders use str.format: tr(lang, "Die
{d}er", d=90). A text without an English entry stays German, so nothing is lost.

Which language: a user's own setting, else the server language (services/settings.py,
services/server_settings.py). Texts nobody in particular reads (job messages) follow the server.
"""

from sqlalchemy import Connection

LANGS = ("de", "en")

EN: dict[str, str] = {
    # auto-playlists: built-in rules (analysis/autoplaylists.py)
    "Workout": "Workout",
    "Schnell und energiegeladen.": "Fast and full of energy.",
    "Zum Entspannen": "To relax",
    "Ruhig und langsam.": "Calm and slow.",
    "Party": "Party",
    "Tanzbar mit Druck.": "Danceable with punch.",
    "Konzentration": "Focus",
    "Gleichmäßig, nicht zu laut, warmer Klang.": "Even, not too loud, warm sound.",
    "Gute Laune": "Good mood",
    "Dur, flott und lebendig.": "Major key, upbeat and lively.",
    "Morgens": "Morning",
    "Wach werden: leicht, hell und im mittleren Tempo.": "Waking up: light, bright and at a medium tempo.",
    "Abends": "Evening",
    "Zur Ruhe kommen: warm, gleichmäßig und nicht zu schnell.": "Winding down: warm, even and not too fast.",
    "Fröhlich": "Happy",
    "Melancholisch": "Melancholic",
    "Kraftvoll": "Powerful",
    "Entspannt": "Relaxed",
    # auto-playlists: mixes named after their traits
    "schnell": "fast",
    "langsam": "slow",
    "energiegeladen": "energetic",
    "ruhig": "calm",
    "tanzbar": "danceable",
    "hell": "bright",
    "warm": "warm",
    "dynamisch": "dynamic",
    "gleichmäßig": "even",
    "in Dur": "in major",
    "in Moll": "in minor",
    "fröhlich": "happy",
    "melancholisch": "melancholic",
    "kraftvoll": "powerful",
    "entspannt": "relaxed",
    "Mix: {traits}": "Mix: {traits}",
    "bunt gemischt": "all sorts",
    "Ähnlich klingende Titel.": "Tracks that sound alike.",
    # the mood playlists from the lists (analysis/list_mixes.py): the note while nothing was added
    "Ergänzungen aus deiner Bibliothek kommen dazu, sobald die Audioanalyse genug Titel erfasst hat. "
    "Ohne Audioanalyse bleibt es bei dieser Auswahl.": (
        "Additions from your library follow once the audio analysis has covered enough tracks. "
        "Without audio analysis, it stays with this selection."
    ),
    # auto-playlists: genres, decades, styles (genre names are English, except this one)
    "Klassik": "Classical",
    "{names} und mehr.": "{names} and more.",
    "Mit {names}.": "With {names}.",
    "Die {d}er": "The {d}s",
    # the countries of the artists (analysis/autoplaylists.py, services/countries.py): {country} is "Schweden" / "den Vereinigten Staaten"
    "Musik aus {country}": "Music from {country}",
    "Titel von Künstlern aus {country}, in deiner Bibliothek.": "Tracks by artists from {country}, in your library.",
    "{name} der {d}er": "{name} of the {d}s",
    "Gehört zu {genre}.": "Part of {genre}.",
    # what kind of playlist, on the covers of the auto-playlists (analysis/auto_covers.py)
    "Stimmung": "Mood",
    "Mix": "Mix",
    "Klang-Mix": "Sound mix",
    "Eigene Regel": "Custom rule",
    "Stil": "Style",
    "Jahrzehnt": "Decade",
    "Genre & Jahrzehnt": "Genre & decade",
    "Playlist": "Playlist",
    # covers of the playlists from a list (analysis/chart_covers.py)
    "Nr.1 Hits": "No.1 Hits",
    "{d}er": "{d}s",
    "Österreich": "Austria",
    "Spanien": "Spain",
    "Deutschland": "Germany",
    "Italien": "Italy",
    "Kanada": "Canada",
    "Südkorea": "South Korea",
    "USA": "USA",
    "Großbritannien": "UK",
    "Frankreich": "France",
    "Japan": "Japan",
    "Schweiz": "Switzerland",
    # why a track is where it is (analysis/explain.py, analysis/why.py), for admins
    "hohe Energie": "high energy",
    "heller Klang": "bright sound",
    "warmer Klang": "warm sound",
    "{key}-Dur": "{key} major",
    "{key}-Moll": "{key} minor",
    "Startpunkt": "Starting point",
    "Eigener Titel": "Own track",
    "Vom Album": "From the album",
    "Vom Künstler": "From the artist",
    "Klingt ähnlich": "Sounds similar",
    "Ähnliche Merkmale ({text})": "Similar features ({text})",
    "Ähnliche Merkmale": "Similar features",
    "Passt zu deinem Geschmack": "Fits your taste",
    "Fans von {via} hören auch {artist}": "Fans of {via} also listen to {artist}",
    "Fans hören auch": "Fans also listen to",
    "diese Band": "this band",
    "Genre: {text}": "Genre: {text}",
    "Genre/Jahr": "Genre/year",
    "Ersatz, {text}": "Fallback, {text}",
    " · in ähnlichem Radio übersprungen (× {factor})": " · skipped in a similar radio (× {factor})",
    # radio suggestions on the start page (services/radio_suggestions.py)
    "Oft gehört": "Played a lot",
    "Gerade viel gehört": "Played a lot lately",
    "Länger nicht gehört": "Not played for a while",
    "Aus deinen Lieblingssongs": "From your favorite songs",
    # recently played (services/personal.py)
    "von {name}": "by {name}",
    # Discover (services/discover.py)
    "Künstler": "Artist",
    "In Richtung von": "In the direction of",
    # "Noch nie gehört" (services/never_heard.py)
    "Noch nie gehört": "Never heard",
    "Noch nie gehört: {theme}": "Never heard: {theme}",
    "Ähnlich wie {name}": "Like {name}",
    "Aus deiner Bibliothek, bisher nie gespielt.": "From your library, never played yet.",
    # rule fields (analysis/rules.py)
    "Genre": "Genre",
    "Stil (erkannt)": "Style (detected)",
    "Album": "Album",
    "Titel": "Title",
    "Jahr": "Year",
    "Hinzugefügt vor (Tage)": "Added (days ago)",
    "Länge": "Length",
    "Tempo": "Tempo",
    "Energie": "Energy",
    "Tanzbarkeit": "Danceability",
    "Klangfarbe (hell)": "Timbre (bright)",
    "Dynamik": "Dynamics",
    "Tonart": "Key",
    "Tongeschlecht": "Mode",
    "Traurig": "Sad",
    "Aggressiv": "Aggressive",
    # job messages (analysis/tasks.py, scanner/tasks.py)
    "Modelle werden geladen": "Loading the models",
    "Analyse startet": "Analysis is starting",
    "{done} von {total} analysiert · {last}": "{done} of {total} analyzed · {last}",
    "Genres werden vereinheitlicht": "Unifying genres",
    "Auto-Playlists werden erzeugt": "Generating auto playlists",
    "Ähnliche Künstler werden abgefragt": "Fetching similar artists",
    "Künstlerdaten werden von MusicBrainz geholt": "Fetching artist data from MusicBrainz",
    "Beliebtheit der Titel wird von ListenBrainz geholt": "Fetching the popularity of tracks from ListenBrainz",
    "Herkunftsländer werden von ListenBrainz geholt": "Fetching countries of origin from ListenBrainz",
    "Künstlerbilder werden gesucht": "Looking for artist pictures",
    "Foto: {author}, {license}, Wikimedia Commons": "Photo: {author}, {license}, Wikimedia Commons",
    "Foto: {license}, Wikimedia Commons": "Photo: {license}, Wikimedia Commons",
    # the Mix der Woche (services/weekly_mix.py)
    "Mix der Woche: {style}": "Mix of the week: {style}",
    "{genre}, {tempo}": "{genre}, {tempo}",
    "ruhiges Tempo": "slow tempo",
    "mittleres Tempo": "medium tempo",
    "schnelles Tempo": "fast tempo",
    "Jede Woche neu aus deinem Geschmack: {style}. Ein paar bekannte Titel, die meisten selten oder nie gehört.": (
        "New every week, from your taste: {style}. A few tracks you know, most of them rarely or never played."
    ),
    # demo mode (services/demo.py), for Subsonic apps
    "In der Demo ist das nicht möglich.": "Not possible in the demo.",
    # devices (api/devices.py)
    "Unbekanntes Gerät": "Unknown device",
}


def tr(lang: str, de: str, **params) -> str:
    """`de` in `lang`, with its {placeholders} filled in."""
    text = EN.get(de, de) if lang == "en" else de
    return text.format(**params) if params else text


def server_language(conn: Connection) -> str:
    from audium.services.server_settings import server_setting

    return server_setting(conn, "language")


def user_language(conn: Connection, user_id: int) -> str:
    """The language a user sees: their own choice, else the server language."""
    from audium.services.settings import get_settings

    lang = get_settings(conn, user_id)["language"]
    return server_language(conn) if lang == "server" else lang
