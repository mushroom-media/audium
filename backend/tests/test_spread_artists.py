"""Auto-playlists do not play one artist's tracks back to back (autoplaylists._spread_artists)."""

from audium.analysis.autoplaylists import _spread_artists


def spread(artists: str) -> str:
    """One letter per track, the artist; returns the letters in the new order."""
    items = [(i, None) for i in range(len(artists))]
    out = _spread_artists(items, dict(enumerate(artists)))
    assert sorted(out) == items  # the same tracks, nothing lost or doubled
    return "".join(artists[t] for t, _ in out)


def neighbours(artists: str) -> int:
    return sum(a == b for a, b in zip(artists, artists[1:], strict=False))


def test_blocks_of_one_artist_are_pulled_apart():
    assert neighbours(spread("aaabbbcccddd")) == 0


def test_an_order_without_repeats_stays_as_it_is():
    assert spread("abcdabcd") == "abcdabcd"


def test_an_artist_with_more_than_half_does_not_pile_up_at_the_end():
    assert spread("aaaabcd") == "abacada"


def test_one_artist_only_and_nothing_at_all():
    assert spread("aaa") == "aaa"
    assert spread("") == ""


def test_tracks_of_one_artist_keep_their_order_and_reason():
    items = [(1, "x"), (2, "y"), (3, "z")]
    out = _spread_artists(items, {1: "a", 2: "a", 3: "b"})
    assert out == [(1, "x"), (3, "z"), (2, "y")]
