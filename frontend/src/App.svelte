<script lang="ts">
  import { byAudium, byLine } from "./lib/owner";
  import { onMount, tick, untrack } from "svelte";
  import { basePath, currentConnection, setUnauthorizedHandler, type Unauthorized } from "./lib/api";
  import Icon, { type IconName } from "./lib/components/Icon.svelte";
  import PlaylistCover from "./lib/components/PlaylistCover.svelte";
  import CardPlay from "./lib/components/CardPlay.svelte";
  import { peek } from "./lib/peek";
  import Cover from "./lib/components/Cover.svelte";
  import { sideCover, toggleSideCover } from "./lib/sideCover.svelte";
  import Overlays from "./lib/components/Overlays.svelte";
  import PlayerBar from "./lib/components/PlayerBar.svelte";
  import QueuePanel from "./lib/components/QueuePanel.svelte";
  import { queueMustClose } from "./lib/queueOverlay";
  import WindowFrame, { frameKind, ownFrame } from "./lib/components/WindowFrame.svelte";
  import { devices } from "./lib/devices.svelte";
  import { startTabs } from "./lib/tabs.svelte";
  import { startBook } from "./lib/book.svelte";
  import { discoverActive, searchBack, tabsFor } from "./lib/phoneTabs";
  import { localPlayer, player } from "./lib/player.svelte";
  import { followWidgets, native, nativePlayback } from "./lib/native";
  import { followWidget, widgetMove } from "./lib/widgetOpen";
  import { defineRoutes, goBack, href, navigate, recallEntry, rememberEntry, router, startRouter } from "./lib/router.svelte";
  import { openMenu, toast } from "./lib/ui.svelte";
  import { longPressMenu } from "./lib/longPress";
  import { playAuto, playFavorites, playPlaylist } from "./lib/playPlaylist";
  import { disconnectEvents, forgetPlaylists, loadMine, mine, newPlaylistFlow, unsubscribe } from "./lib/mine.svelte";
  import { loadRecentSearches, rememberSearch } from "./lib/recentSearches.svelte";
  import { isDemo, session, startSession } from "./lib/session.svelte";
  import { link, watchLink } from "./lib/link.svelte";
  import { LOCAL_NETWORK_HINT, localNetwork } from "./lib/localNetwork.svelte";
  import LinkNotice from "./lib/components/LinkNotice.svelte";
  import { avatarInitial, avatarStyle } from "./lib/avatar";
  import { headerTitle } from "./lib/headerTitle.svelte";
  import { appUpdate, watchAppUpdate, watchIdleRestart } from "./lib/appUpdate.svelte";
  import { takeRestore } from "./lib/idleRestart";
  import { appFullscreen, desktopApp, setNowPlayingFullscreen } from "./lib/appFullscreen.svelte";
  import { startSwipeNav } from "./lib/swipeNav.svelte";
  import { startExternalLinks } from "./lib/externalLinks";
  import SwipeHint from "./lib/components/SwipeHint.svelte";
  // The start page is what a visit opens with: in the main bundle. Every other page, the login
  // too (most visits are signed in), loads when it is needed (see lazyRoute).
  import Home from "./routes/Home.svelte";
  import { lazyRoute, preloadRoutes } from "./lib/lazyRoute.svelte";
  import { initWelcome, welcome } from "./lib/welcome.svelte";
  import { confirmModal, devicePickerDialog, newPlaylistDialog, rewindBlock, trackInfoDialog } from "./lib/dialogs.svelte";
  import { msg, t } from "./lib/i18n.svelte";
  import { can } from "./lib/source.svelte";
  import { activeKind, findSources, sources, switchTo } from "./lib/sourceSwitch.svelte";
  import { usesDevice } from "./lib/localSource";
  import { spaceBelongsToControl } from "./lib/spaceKey";
  import { downloadColumnShown } from "./lib/downloadState.svelte";
  import { DOWNLOAD_COLUMN } from "./lib/trackColumns";
  import { downloadColumnOn } from "./lib/narrowList.svelte";

  const pages = {
    audiobooks: lazyRoute(() => import("./routes/Audiobooks.svelte")),
    album: lazyRoute(() => import("./routes/Album.svelte")),
    artist: lazyRoute(() => import("./routes/Artist.svelte")),
    auto: lazyRoute(() => import("./routes/AutoPlaylist.svelte")),
    neverHeard: lazyRoute(() => import("./routes/NeverHeard.svelte")),
    discoverBrowse: lazyRoute(() => import("./routes/DiscoverBrowse.svelte")),
    discover: lazyRoute(() => import("./routes/Discover.svelte")),
    favoriteAlbums: lazyRoute(() => import("./routes/FavoriteAlbums.svelte")),
    favorites: lazyRoute(() => import("./routes/Favorites.svelte")),
    genres: lazyRoute(() => import("./routes/Genres.svelte")),
    library: lazyRoute(() => import("./routes/Library.svelte")),
    playlist: lazyRoute(() => import("./routes/Playlist.svelte")),
    playlists: lazyRoute(() => import("./routes/Playlists.svelte")),
    profile: lazyRoute(() => import("./routes/Profile.svelte")),
    radio: lazyRoute(() => import("./routes/Radio.svelte")),
    search: lazyRoute(() => import("./routes/Search.svelte")),
    settings: lazyRoute(() => import("./routes/Settings.svelte")),
    setup: lazyRoute(() => import("./routes/Setup.svelte")),
    similar: lazyRoute(() => import("./routes/Similar.svelte")),
  };
  // The apps' welcome assistant (first start, and again from the settings): only the apps have it, so
  // the web build leaves it out (the constant), and it loads when it is needed.
  const welcomePage = import.meta.env.VITE_AUDIUM_APP === "1" ? lazyRoute(() => import("./routes/Welcome.svelte")) : null;
  if (import.meta.env.VITE_AUDIUM_APP === "1") initWelcome();
  const authPage = lazyRoute(() => import("./routes/Auth.svelte"));
  // The big player view: loads when first opened, and with the other pages once the app is up.
  const nowPlayingView = lazyRoute(() => import("./lib/components/NowPlaying.svelte"));
  // The current route's lazy page, for the message when it cannot load (settingsPage is settings).
  const lazyPage = $derived(
    (pages as Record<string, { failed: boolean; retry(): void }>)[router.route.name === "settingsPage" ? "settings" : router.route.name],
  );

  defineRoutes({
    home: "/",
    library: "/library",
    albums: "/albums",
    audiobooks: "/audiobooks",
    album: "/albums/:id",
    artists: "/artists",
    artist: "/artists/:id",
    tracks: "/tracks",
    playlists: "/playlists",
    playlist: "/playlists/:id",
    discover: "/discover",
    genres: "/genres",
    neverHeard: "/discover/never-heard",
    discoverBrowse: "/discover/:kind/:value",
    auto: "/discover/:id",
    similar: "/tracks/:id/similar",
    radio: "/radio/:kind/:id",
    favorites: "/favorites",
    favoriteAlbums: "/favorites/albums",
    profile: "/profile",
    search: "/search",
    settings: "/settings",
    settingsPage: "/settings/:section",
    admin: "/admin",
    login: "/login",
    setup: "/setup",
    invite: "/invite/:token",
  });

  const NAV: { name: string; path: string; label: string; icon: IconName }[] = [
    { name: "home", path: "/", label: msg("Start"), icon: "home" },
    { name: "search", path: "/search", label: msg("Suche"), icon: "search" },
    { name: "library", path: "/library", label: msg("Bibliothek"), icon: "album" },
    { name: "discover", path: "/discover", label: msg("Entdecken"), icon: "compass" },
    { name: "profile", path: "/profile", label: msg("Profil"), icon: "user" },
  ];
  // Discover needs a server (auto-playlists, mixes); the device's own music has none.
  const nav = $derived(NAV.filter((n) => n.name !== "discover" || can("discover")));
  const booksShown = $derived(can("discover") && session.settings.audiobooks === "on" && session.settings.has_audiobooks);
  $effect(() => startBook());
  const PUBLIC = new Set(["login", "setup", "invite"]);

  let searchInput: HTMLInputElement | undefined = $state();
  let searchValue = $state("");
  // While the field has focus it stays visible even when the page's title has pushed it away.
  let searchFocused = $state(false);
  let searchTimer: ReturnType<typeof setTimeout> | undefined;
  let skipFocused = $state(false);

  // The app: what is set up (device folders, a server login), again after each login or logout.
  // Downloads from the server (lib/downloads.svelte.ts): with its token after a login, without
  // after a logout. The constant as a value: the web build leaves the import out.
  const followDownloads =
    import.meta.env.VITE_AUDIUM_APP === "1"
      ? (fromServer: boolean) => void import("./lib/downloads.svelte").then((d) => (fromServer ? d.startDownloads() : d.stopDownloads()))
      : null;
  const forgetDownloads =
    import.meta.env.VITE_AUDIUM_APP === "1"
      ? (u: Unauthorized) => {
          const server = currentConnection()?.server;
          if (server) void import("./lib/downloads.svelte").then((d) => (d.revoked(u) ? d.forgetServer(server) : undefined));
        }
      : null;
  // The constant as the condition of the block, not an early return: the web build leaves it out.
  $effect(() => {
    if (import.meta.env.VITE_AUDIUM_APP === "1" && session.ready) {
      void session.user; // read: the effect runs again on login and logout
      void findSources();
      followDownloads?.(!!session.user && !usesDevice());
    }
  });
  // The column "downloaded" of track lists (trackColumns.ts): one variable for every row and head.
  $effect(() => {
    if (import.meta.env.VITE_AUDIUM_APP === "1")
      document.documentElement.style.setProperty("--dl", downloadColumnOn(downloadColumnShown()) ? DOWNLOAD_COLUMN : "");
  });

  onMount(() => {
    setUnauthorizedHandler((u) => {
      // The app's password revoked on the server: its downloads go too (lib/downloads.svelte.ts).
      forgetDownloads?.(u);
      session.user = null;
    });
    startRouter();
    player.init();
    startTabs(); // several tabs of this browser are one player
    watchLink();
    // The app looks for the server by itself (the web build leaves it out: its pages ask all the time).
    if (import.meta.env.VITE_AUDIUM_APP === "1") void import("./lib/linkWatch").then((m) => m.watchServer());
    startSession();
    watchAppUpdate();
    if (import.meta.env.VITE_AUDIUM_APP === "1" && desktopApp) {
      // Back after a restart for an update (idleRestart.ts): the same page, with what was open.
      const back = takeRestore();
      if (back) {
        navigate(back.path, { replace: true });
        if (back.queueOpen) player.queueOpen = true;
        // "Now playing" goes full screen, which would bring a window that came back behind the
        // others to the front: it opens once the window is in front anyway.
        const openNowPlaying = () => (player.nowPlayingOpen = true);
        if (back.nowPlaying && document.hasFocus()) openNowPlaying();
        else if (back.nowPlaying) addEventListener("focus", openNowPlaying, { once: true });
      }
      watchIdleRestart({
        playing: () => localPlayer.playing || localPlayer.buffering,
        place: () => ({ path: location.pathname.slice(basePath.length) + location.search, nowPlaying: player.nowPlayingOpen, queueOpen: player.queueOpen }),
        save: () => localPlayer.saveNow(),
      });
    }
    preloadRoutes([...Object.values(pages), authPage, trackInfoDialog, newPlaylistDialog, confirmModal, rewindBlock, devicePickerDialog, nowPlayingView]);
    if (import.meta.env.VITE_AUDIUM_APP === "1" && nativePlayback) {
      // The Android app: a widget opened it at an album, the start page or the player.
      // An album of the other source than the app plays from now (ids mean other albums there):
      // the app switches to it, and the page starts again at the album.
      const go = { switchTo, nowPlaying: () => (player.nowPlayingOpen = true), navigate, reload: (path: string) => location.replace(href(path)) };
      followWidgets((raw) => followWidget(widgetMove(raw, (location.pathname.slice(basePath.length) || "/") + location.search, activeKind()), go));
      // The playlist widget shows the built-in cover designs as the app draws them; well after
      // the start and one by one (presetCovers.ts), so drawing them (once after an install or a
      // changed design) does not slow down the start or what the user does then.
      setTimeout(() => {
        import("./lib/presetCovers").then((m) => m.syncPresetCovers(native.presetCovers)).catch(() => {});
      }, 10_000);
    }
    if (desktopApp) {
      startSwipeNav(); // browsers swipe back and forward themselves
      startExternalLinks();
    }
  });

  // Gatekeeping: unauthenticated users only see login/setup/invite.
  $effect(() => {
    if (!session.ready) return;
    const name = router.route.name;
    if (!session.user && !PUBLIC.has(name)) navigate(session.needsSetup ? "/setup" : "/login", { replace: true });
    else if (session.user && (name === "login" || (name === "setup" && session.user.role !== "admin"))) navigate("/", { replace: true });
    else if (session.user && session.setupPending && name !== "setup") navigate("/setup", { replace: true });
  });

  // The former admin page is part of the settings now; keep old links working.
  $effect(() => {
    if (router.route.name !== "admin") return;
    const tab = router.route.query.get("tab");
    navigate(`/settings/${tab === "users" || tab === "jobs" ? tab : "library"}`, { replace: true });
  });

  // Alben, Titel and Künstler are tabs of the library now; keep old links (and saved queue sources) working.
  $effect(() => {
    const name = router.route.name;
    if (name !== "albums" && name !== "tracks" && name !== "artists") return;
    const q = router.route.query.get("q");
    navigate(`/library?tab=${name}${q ? `&q=${encodeURIComponent(q)}` : ""}`, { replace: true });
  });

  $effect(() => {
    player.quality = session.settings.stream_quality;
    localPlayer.setReplayGain(session.settings.replay_gain);
    localPlayer.crossfade = session.settings.crossfade === "on" ? session.settings.crossfade_s : 0;
    localPlayer.endless = session.settings.endless === "on";
  });

  // Playlists, favorites and the live-update connection belong to the logged-in user.
  $effect(() => {
    if (session.user) {
      loadMine().catch(() => {});
      loadRecentSearches();
    } else {
      disconnectEvents();
      forgetPlaylists();
    }
  });

  /** The sidebar row under the pointer or with the focus: only it has the play button (peek.ts). */
  // Each on its own: the focus can be on one and the pointer on another.
  let pointed = $state<Record<string, boolean>>({});
  const point = (key: string, on: boolean) => (pointed[key] = on);
  /** The list entry the player is playing from (also while paused): bold, in the highlight colour. */
  const isNow = (ref: string) => player.source?.ref === ref;
  const startPlaying = (started: Promise<unknown>) => started.catch(() => toast(t("Fehlgeschlagen")));

  async function newPlaylist() {
    const pl = await newPlaylistFlow();
    if (pl) navigate(`/playlists/${pl.id}`);
  }

  // Follow the URL (back/forward, links), but not our own debounced navigation: the URL holds the
  // trimmed query, and copying it back would eat the space the user just typed.
  $effect(() => {
    if (router.route.name !== "search") return;
    const q = router.route.query.get("q") ?? "";
    if (q !== untrack(() => searchValue).trim()) searchValue = q;
  });

  function onSearch(value: string) {
    searchValue = value;
    clearTimeout(searchTimer);
    // Debounced: one request per pause in typing, not per keystroke.
    searchTimer = setTimeout(() => {
      const q = value.trim();
      const target = `/search${q ? `?q=${encodeURIComponent(q)}` : ""}`;
      navigate(target, { replace: router.route.name === "search" });
    }, 220);
  }

  // Enter: search right away, and remember the query.
  function onSearchKey(e: KeyboardEvent & { currentTarget: HTMLInputElement }) {
    if (e.key !== "Enter") return;
    const q = e.currentTarget.value.trim();
    clearTimeout(searchTimer);
    navigate(`/search${q ? `?q=${encodeURIComponent(q)}` : ""}`, { replace: router.route.name === "search" });
    rememberSearch({ kind: "query", q });
    if (window.matchMedia("(max-width: 860px)").matches) e.currentTarget.blur(); // closes the keyboard
  }

  // Phones show the search field only on the search page; opening it empty starts typing there.
  // Coming back to it with "back" does not (the keyboard would cover the page).
  $effect(() => {
    if (router.route.name !== "search" || untrack(() => searchValue) || recallEntry("search:opened")) return;
    rememberEntry("search:opened", true);
    tick().then(() => searchInput?.focus());
  });

  function onKey(e: KeyboardEvent) {
    const t = e.target as HTMLElement;
    if (t.isContentEditable || ["INPUT", "SELECT", "TEXTAREA"].includes(t.tagName)) {
      if (e.key === "Escape") t.blur();
      return;
    }
    // Space belongs to a focused button, menu item, summary ...: it presses that, not play/pause.
    if (spaceBelongsToControl(e)) return;
    if (e.ctrlKey || e.metaKey || e.altKey || session.settings.shortcuts === "off") return;
    const seekKeys = session.settings.seek_keys === "on";
    const actions: Record<string, (() => void) | undefined> = {
      " ": () => player.toggle(),
      // Shift+←/→ skip tracks; plain ←/→ seek only when the user turned that on (seek_keys).
      ArrowLeft: e.shiftKey ? () => player.prev() : seekKeys ? () => player.seek(player.position - 10) : undefined,
      ArrowRight: e.shiftKey ? () => player.next() : seekKeys ? () => player.seek(player.position + 10) : undefined,
      // Plain ↑/↓ scroll the page; with Shift they change the volume.
      ArrowUp: e.shiftKey ? () => player.setVolume(player.volume + 0.05) : undefined,
      ArrowDown: e.shiftKey ? () => player.setVolume(player.volume - 0.05) : undefined,
      m: () => player.setMuted(!player.muted),
      s: () => player.toggleShuffle(),
      r: () => player.cycleRepeat(),
      q: () => (player.queueOpen = !player.queueOpen),
      n: () => (player.nowPlayingOpen = !player.nowPlayingOpen),
      "/": () => searchInput?.focus(),
    };
    const action = actions[e.key];
    if (action) {
      e.preventDefault();
      action();
    }
  }

  // Detail pages get a back button; the fallback is where it leads when there is no app history.
  const BACK: Record<string, string> = {
    album: "/library?tab=albums",
    artist: "/library?tab=artists",
    playlist: "/",
    favorites: "/profile",
    favoriteAlbums: "/profile",
    auto: "/discover",
    neverHeard: "/discover",
    discoverBrowse: "/discover",
    genres: "/discover",
    similar: "/library?tab=tracks",
    radio: "/",
    settingsPage: "/settings",
  };

  // Phones lay the top bar over the page (except on the search page). With just the logo it
  // scrolls away with the page; with a back button it stays, see-through at first (the button a
  // bubble), and turns solid with the page's title once the heading has scrolled under it.
  const phoneQuery = typeof matchMedia === "function" ? matchMedia("(max-width: 860px)") : null;
  let phone = $state(phoneQuery?.matches ?? false);
  $effect(() => {
    if (!phoneQuery) return;
    const update = () => (phone = phoneQuery.matches);
    phoneQuery.addEventListener("change", update);
    return () => phoneQuery.removeEventListener("change", update);
  });
  // Phones with a server: search and Entdecken are one tab (the search field at the top of Entdecken
  // leads to /search, whose back arrow leads back). The device's own music has no Entdecken, so its
  // tab "Suche" stays.
  const merged = $derived(phone && can("discover"));
  const tabs = $derived(tabsFor(nav, merged));
  // Wide windows show the settings sections side by side, so a settings page needs no back
  // button there; on phones /settings is the list and each section a page of its own.
  const backTo = $derived(router.route.name === "settingsPage" && !phone ? undefined : (searchBack(router.route.name, merged) ?? BACK[router.route.name]));
  const overlay = $derived(router.route.name !== "search" && router.route.name !== "library");
  let pageScroll = $state(0);
  $effect(() => {
    void router.route.name;
    void router.route.params.id;
    pageScroll = 0; // a new page starts at the top (a restored position sends its own scroll event)
  });
  function onPageScroll(e: Event) {
    // The page itself, not a row of covers scrolling sideways inside it.
    if (e.target instanceof HTMLElement && e.target.matches(".page, .scroller")) pageScroll = e.target.scrollTop;
  }
  // The logo bar slides up with the page, at most by its own height (100 %) plus the room above
  // the shell (--frame-top: the status bar in the Android app, edge to edge), or it would stop
  // right behind the status bar's clock. CSS takes the bound, so it follows --frame-top.
  const lift = $derived(phone && overlay && !backTo ? pageScroll : 0);
  // Pages without a watched heading turn solid as soon as anything scrolls under the bar.
  const solid = $derived(headerTitle.text ? headerTitle.shown : pageScroll > 4);

  // WCAG 2.4.2: the browser tab and screen readers say which page this is. Pages with a heading of
  // their own name it (headerTitle, also an album's or playlist's name); the others by route.
  const ROUTE_TITLES: Record<string, string> = {
    home: msg("Start"),
    library: msg("Bibliothek"),
    search: msg("Suche"),
    discover: msg("Entdecken"),
    audiobooks: msg("Hörbücher"),
    profile: msg("Profil"),
  };
  $effect(() => {
    const name = session.user ? headerTitle.text || (ROUTE_TITLES[router.route.name] ? t(ROUTE_TITLES[router.route.name]) : "") : t("Anmelden");
    document.title = name ? `${name} – audium` : "audium";
  });
  const initial = $derived(avatarInitial(session.user?.display_name));
  // The full layout with its top bar (see the {#if} chain below), where the title bar buttons fit.
  const inShell = $derived(session.ready && !!session.user && !PUBLIC.has(router.route.name) && router.route.name !== "setup");

  // Desktop app: "now playing" fills the screen while it is open (also via N, Esc and the back button).
  $effect(() => setNowPlayingFullscreen(player.nowPlayingOpen));

  const active = (name: string) =>
    router.route.name === name ||
    (name === "library" && (router.route.name === "album" || router.route.name === "artist")) ||
    (name === "discover" && discoverActive(router.route.name, merged)) ||
    (name === "profile" && (router.route.name === "favorites" || router.route.name === "favoriteAlbums")) ||
    (name === "settings" && router.route.name === "settingsPage");
</script>

<svelte:window onkeydown={onKey} />

<!-- A list's name in the sidebar; while that list plays, a speaker marks it (a text for screen readers, not only the picture). -->
{#snippet pname(name: string, ref: string)}<span class="pl-name">{name}</span>{#if player.playing && player.source?.ref === ref}<span
      class="pl-shared"
      role="img"
      aria-label={t("Spielt")}
    >
      <Icon name="volume" size={13} />
    </span>{/if}{/snippet}

{#snippet loadFailed(page: { retry(): void })}
  <div class="page">
    <p class="empty" role="alert">
      {t("Diese Seite konnte nicht geladen werden.")}
      <button class="btn small" onclick={() => page.retry()}>{t("Erneut versuchen")}</button>
    </p>
  </div>
{/snippet}

{#if desktopApp}<SwipeHint />{/if}
{#if import.meta.env.VITE_AUDIUM_APP === "1" && ownFrame && !appFullscreen.on}<WindowFrame strip={!inShell || phone || player.nowPlayingOpen} />{/if}

{#if !session.ready}
  <!-- Not a logout: the server is starting (e.g. after an update) or not reachable; startSession tries again. -->
  <div class="boot" aria-busy="true">
    {#if session.waiting}
      <p role="status">
        {session.waiting === "starting"
          ? t("audium startet …")
          : session.waiting === "connecting"
            ? t("Verbinde mit dem Server …")
            : import.meta.env.VITE_AUDIUM_APP === "1" && localNetwork.denied
              ? t(LOCAL_NETWORK_HINT)
              : t("Server nicht erreichbar – neuer Versuch …")}
      </p>
    {/if}
  </div>
{:else if import.meta.env.VITE_AUDIUM_APP === "1" && welcome.open}
  {@const Welcome = welcomePage?.component}
  {#if Welcome}<Welcome />{:else if welcomePage?.failed}{@render loadFailed(welcomePage)}{:else}<div class="boot" aria-busy="true"></div>{/if}
{:else if session.user && router.route.name === "setup"}
  {@const Setup = pages.setup.component}
  {#if Setup}<Setup />{:else if pages.setup.failed}{@render loadFailed(pages.setup)}{/if}
{:else if !session.user || PUBLIC.has(router.route.name)}
  {@const Auth = authPage.component}
  {#if Auth}
    {#if router.route.name === "invite"}
      <Auth mode="invite" token={router.route.params.token} />
    {:else}
      <Auth mode={session.needsSetup ? "setup" : "login"} />
    {/if}
  {:else if authPage.failed}{@render loadFailed(authPage)}{/if}
{:else}
  <!-- WCAG 2.4.1: past the navigation to the page with the keyboard. Seen only while focused; the
       look is inline, the CSS bundle is at its quality-gate limit. -->
  <a
    href="#main"
    class:sr-only={!skipFocused}
    style={skipFocused
      ? "position:fixed;top:8px;left:8px;z-index:1000;padding:10px 16px;border-radius:8px;background:var(--accent);color:var(--accent-contrast);font-weight:600"
      : undefined}
    onfocus={() => (skipFocused = true)}
    onblur={() => (skipFocused = false)}
    onclick={(e) => {
      e.preventDefault();
      document.getElementById("main")?.focus();
    }}
  >
    {t("Zum Inhalt springen")}
  </a>
  <div
    class="shell"
    class:framed={ownFrame}
    class:frame-buttons={frameKind === "buttons"}
    class:frame-mac={frameKind === "mac"}
    class:queue-open={player.queueOpen}
    class:own-top={router.route.name === "library"}
    class:overlay
  >
    <nav class="side" aria-label={t("Navigation")}>
      <a class="logo" href={href("/")} aria-label={t("audium Start")}>
        <svg viewBox="0 0 64 64" width="26" height="26" aria-hidden="true">
          <g fill="currentColor">
            <rect x="14" y="26" width="6" height="12" rx="3" /><rect x="24" y="18" width="6" height="28" rx="3" /><rect
              x="34"
              y="12"
              width="6"
              height="40"
              rx="3"
            /><rect x="44" y="22" width="6" height="20" rx="3" />
          </g>
        </svg>
        <span>audium</span>
      </a>
      <!-- Search and profile live in the top bar on wide screens. -->
      {#each nav.filter((n) => n.name !== "search" && n.name !== "profile") as n (n.name)}
        <a href={href(n.path)} class:active={active(n.name)} aria-current={active(n.name) ? "page" : undefined}>
          <Icon name={n.icon} /> <span>{t(n.label)}</span>
        </a>
      {/each}

      <!-- Audiobooks: with a server, unless the user hid them (Einstellungen > Wiedergabe). -->
      {#if booksShown}
        <a href={href("/audiobooks")} class:active={active("audiobooks")} aria-current={active("audiobooks") ? "page" : undefined}>
          <Icon name="book" /> <span>{t("Hörbücher")}</span>
        </a>
      {/if}

      <!-- Own playlists and favorites: with a server, or once the device keeps them. -->
      {#if can("playlists")}
        <div class="side-head">
          <a class="side-title" href={href("/playlists")} class:active={active("playlists")} aria-current={active("playlists") ? "page" : undefined}>
            {t("Playlists")}
          </a>
          <span class="side-btns">
            {#if !isDemo()}<button class="icon-btn" title={t("Neue Playlist")} aria-label={t("Neue Playlist")} onclick={newPlaylist}>
                <Icon name="plus" size={18} />
              </button>{/if}
          </span>
        </div>
        <div class="side-lists">
          <a
            href={href("/favorites")}
            class:active={active("favorites")}
            class="pl"
            class:now={isNow("favorites")}
            use:peek={(on) => point("favorites", on)}
            ondblclick={() => startPlaying(playFavorites())}
          >
            <span class="pl-art fav" style="position:relative">
              <Icon name="heart" size={14} filled />
              {#if pointed.favorites}<CardPlay cover ref="favorites" name={t("Lieblingssongs")} start={playFavorites} />{/if}
            </span>{@render pname(t("Lieblingssongs"), "favorites")}
          </a>
          {#each mine.playlists as p (p.id)}
            <a
              href={href(`/playlists/${p.id}`)}
              use:longPressMenu
              oncontextmenu={(e) => openMenu(e, { kind: "playlist", playlist: p }, p.name)}
              ondblclick={() => startPlaying(playPlaylist(p))}
              use:peek={(on) => point(`playlist:${p.id}`, on)}
              class="pl"
              class:now={isNow(`playlist:${p.id}`)}
              class:active={router.route.name === "playlist" && router.route.params.id === String(p.id)}
              title="{p.name} · {byLine(p)}"
            >
              <span class="pl-art" style="position:relative">
                <PlaylistCover playlist={p} size={64} />
                {#if pointed[`playlist:${p.id}`]}<CardPlay cover ref="playlist:{p.id}" name={p.name} start={() => playPlaylist(p)} />{/if}
              </span>
              {@render pname(p.name, `playlist:${p.id}`)}
              {#if p.role !== "owner"}<span class="pl-shared" aria-label={t("geteilt")}><Icon name="share" size={13} /></span>{/if}
            </a>
          {/each}
          <!-- Saved auto-playlists and mixes: they follow audium's playlist (a spark marks them). -->
          {#each mine.subscriptions as s (s.key)}
            {#if s.auto_id !== null}
              {@const autoId = s.auto_id}
              <a
                href={href(`/discover/${autoId}`)}
                class="pl"
                class:now={isNow(`auto:${autoId}`)}
                use:peek={(on) => point(s.key, on)}
                ondblclick={() => startPlaying(playAuto(autoId, s.name))}
                class:active={router.route.name === "auto" && router.route.params.id === String(s.auto_id)}
                title="{s.name} · {byAudium()}"
              >
                <span class="pl-art" style="position:relative">
                  <Cover hash={s.cover} size={64} />
                  {#if pointed[s.key]}<CardPlay cover ref="auto:{autoId}" name={s.name} start={() => playAuto(autoId, s.name)} />{/if}
                </span>
                {@render pname(s.name, `auto:${autoId}`)}
                <span class="pl-shared" role="img" aria-label={t("gespeicherter Mix von audium")}><Icon name="spark" size={13} /></span>
              </a>
            {:else}
              <span class="pl gone" title={t("{name} ist nicht mehr verfügbar", { name: s.name })}>
                <span class="pl-art" aria-hidden="true"><Icon name="spark" size={14} /></span>
                <span class="pl-name">{s.name} · {t("nicht mehr verfügbar")}</span>
                <button
                  class="icon-btn small"
                  aria-label={t("{name} entfernen", { name: s.name })}
                  title={t("Entfernen")}
                  onclick={() => unsubscribe(s.key).catch(() => toast(t("Fehlgeschlagen")))}
                >
                  <Icon name="close" size={13} />
                </button>
              </span>
            {/if}
          {/each}
        </div>
      {/if}
      {#if sideCover.open && player.current}
        {@const now = player.current}
        <div class="side-cover">
          <a href={href(`/albums/${now.album_id}`)} title={now.album} aria-label={t("Album {album} öffnen", { album: now.album ?? "" })}>
            <Cover hash={now.cover} size={600} />
          </a>
          <button class="cover-hide" onclick={toggleSideCover} title={t("Großes Cover ausblenden")} aria-label={t("Großes Cover ausblenden")}>
            <Icon name="chevron-down" size={16} />
          </button>
        </div>
      {/if}
    </nav>

    <header
      class="top"
      data-tauri-drag-region={ownFrame || undefined}
      class:searching={router.route.name === "search"}
      class:solid={backTo && solid}
      class:scrolled={pageScroll > 0}
      class:titled={headerTitle.shown && !searchFocused}
      style:transform={lift ? `translateY(max(${-lift}px, calc(-100% - var(--frame-top, 0px))))` : undefined}
    >
      {#if backTo}
        <button class="icon-btn back" title={t("Zurück")} aria-label={t("Zurück")} onclick={() => goBack(backTo)}><Icon name="back" /></button>
      {:else}
        <a class="top-logo" href={href("/")} aria-label={t("audium Start")}>
          <svg viewBox="0 0 64 64" width="24" height="24" aria-hidden="true">
            <g fill="currentColor">
              <rect x="14" y="26" width="6" height="12" rx="3" /><rect x="24" y="18" width="6" height="28" rx="3" /><rect
                x="34"
                y="12"
                width="6"
                height="40"
                rx="3"
              /><rect x="44" y="22" width="6" height="20" rx="3" />
            </g>
          </svg>
          <span>audium</span>
        </a>
      {/if}
      <label class="search">
        <Icon name="search" size={18} />
        <span class="sr-only">{t("Suche")}</span>
        <input
          bind:this={searchInput}
          type="search"
          placeholder={t("Titel, Künstler, Alben")}
          value={searchValue}
          oninput={(e) => onSearch(e.currentTarget.value)}
          onkeydown={onSearchKey}
          onfocus={() => (searchFocused = true)}
          onblur={() => (searchFocused = false)}
          autocomplete="off"
          autocapitalize="off"
          autocorrect="off"
          spellcheck="false"
          enterkeyhint="search"
        />
      </label>
      <!-- The page's heading, once it has scrolled away (see headerTitle.svelte.ts). -->
      <p class="top-title" class:shown={headerTitle.shown} aria-hidden="true">{headerTitle.text}</p>
      <div class="top-end">
        <!-- Desktop app: a new version is downloaded and will be installed on closing (Windows)
             or is installed for the next start (macOS, Linux). Settings > Apps has the details
             and "restart now". -->
        {#if session.settings.demo}<span class="demo-pill" title={t("Demo: Hören und stöbern geht, ändern lässt sich nichts.")}>{t("Demo")}</span>{/if}
        {#if appUpdate.version}<a
            class="update-pill"
            href={href("/settings/apps")}
            title={appUpdate.mode === "next-start"
              ? t("Version {version} ist ab dem nächsten Start da", { version: appUpdate.version })
              : t("Version {version} wird beim Schließen installiert", { version: appUpdate.version })}
          >
            {t("Update bereit")}
          </a>{/if}
        <!-- The app with both the device's music and a server: which one plays (sourceSwitch.svelte.ts). -->
        {#if import.meta.env.VITE_AUDIUM_APP === "1" && sources.device && sources.server}
          <!-- A button, not a select: a select changes with each arrow key, and a switch reloads. -->
          {#if activeKind() === "local"}
            <button class="btn" onclick={() => switchTo("server")}>{t("Zum Server wechseln")}</button>
          {:else}
            <button class="btn" onclick={() => switchTo("local")}>{t("Zum Gerät wechseln")}</button>
          {/if}
        {/if}
        {#if router.route.name === "profile"}<a class="icon-btn" href={href("/settings")} aria-label={t("Einstellungen")} title={t("Einstellungen")}>
            <Icon name="settings" />
          </a>{/if}
        <a
          class="me"
          class:active={active("profile")}
          href={href("/profile")}
          aria-label={t("Profil")}
          title={session.user.display_name}
          style={avatarStyle(session.user.avatar_color)}
        >
          {initial}
        </a>
      </div>
    </header>

    <!-- Before the page in the tab order; shown above the player (grid area "notice"). -->
    <LinkNotice />

    <main
      id="main"
      tabindex="-1"
      class="content"
      onscrollcapture={onPageScroll}
      onfocusin={(e) => {
        if (player.queueOpen && queueMustClose(e.target)) player.queueOpen = false;
      }}
    >
      <!-- link.epoch: the real session replaced the remembered one, the page loads again with it. -->
      <!-- Pages other than the start page show once their file is there (usually already preloaded). -->
      {#key router.route.name + (router.route.params.kind ?? "") + (router.route.params.id ?? "") + (router.route.params.value ?? "") + link.epoch}
        {#if router.route.name === "home"}<Home />
        {:else if router.route.name === "audiobooks"}{@const Audiobooks = pages.audiobooks.component}{#if Audiobooks}<Audiobooks />{/if}
        {:else if router.route.name === "library"}{@const Library = pages.library.component}{#if Library}<Library />{/if}
        {:else if router.route.name === "album"}{@const Album = pages.album.component}{#if Album}<Album id={router.route.params.id} />{/if}
        {:else if router.route.name === "artist"}{@const Artist = pages.artist.component}{#if Artist}<Artist id={router.route.params.id} />{/if}
        {:else if router.route.name === "search"}{@const Search = pages.search.component}{#if Search}<Search />{/if}
        {:else if router.route.name === "settings" || router.route.name === "settingsPage"}{@const Settings = pages.settings.component}{#if Settings}<Settings
              section={router.route.params.section}
            />{/if}
        {:else if router.route.name === "playlist"}{@const Playlist = pages.playlist.component}{#if Playlist}<Playlist id={router.route.params.id} />{/if}
        {:else if router.route.name === "playlists"}{@const Playlists = pages.playlists.component}{#if Playlists}<Playlists />{/if}
        {:else if router.route.name === "favorites"}{@const Favorites = pages.favorites.component}{#if Favorites}<Favorites />{/if}
        {:else if router.route.name === "favoriteAlbums"}{@const FavoriteAlbums = pages.favoriteAlbums.component}{#if FavoriteAlbums}<FavoriteAlbums />{/if}
        {:else if router.route.name === "profile"}{@const Profile = pages.profile.component}{#if Profile}<Profile />{/if}
        {:else if router.route.name === "discover"}{@const Discover = pages.discover.component}{#if Discover}<Discover />{/if}
        {:else if router.route.name === "genres"}{@const Genres = pages.genres.component}{#if Genres}<Genres />{/if}
        {:else if router.route.name === "discoverBrowse"}{@const DiscoverBrowse = pages.discoverBrowse.component}{#if DiscoverBrowse}<DiscoverBrowse
              kind={router.route.params.kind}
              value={router.route.params.value}
            />{/if}
        {:else if router.route.name === "neverHeard"}{@const NeverHeard = pages.neverHeard.component}{#if NeverHeard}<NeverHeard />{/if}
        {:else if router.route.name === "auto"}{@const AutoPlaylist = pages.auto.component}{#if AutoPlaylist}<AutoPlaylist id={router.route.params.id} />{/if}
        {:else if router.route.name === "similar"}{@const Similar = pages.similar.component}{#if Similar}<Similar id={router.route.params.id} />{/if}
        {:else if router.route.name === "radio"}{@const Radio = pages.radio.component}{#if Radio}<Radio
              kind={router.route.params.kind}
              id={router.route.params.id}
            />{/if}
        {:else if router.route.name === "albums" || router.route.name === "tracks"}<!-- redirecting -->
        {:else}<div class="page"><p class="empty">{t("Diese Seite gibt es nicht.")} <a href={href("/")}>{t("Zur Startseite")}</a></p></div>
        {/if}
        {#if lazyPage?.failed}{@render loadFailed(lazyPage)}{/if}
      {/key}
    </main>
    {#if player.queueOpen}<div class="queue"><QueuePanel /></div>{/if}

    <div class="player"><PlayerBar /></div>
    <!-- One block, so the view's own transitions play when it closes (they are local to the nearest block). -->
    {#if player.nowPlayingOpen && nowPlayingView.component}{@const NowPlaying = nowPlayingView.component}<NowPlaying />{/if}

    <Overlays />
    {#if devices.picker}{@const DevicePicker = devicePickerDialog.component}{#if DevicePicker}<DevicePicker />{/if}{/if}

    <nav class="tabs" aria-label={t("Navigation")}>
      {#each tabs as n (n.name)}
        <a href={href(n.path)} class:active={active(n.name)} aria-current={active(n.name) ? "page" : undefined}>
          <Icon name={n.icon} /><span>{t(n.label)}</span>
        </a>
      {/each}
    </nav>
  </div>
{/if}

<style>
  .boot {
    height: calc(100dvh - var(--frame-top, 0px));
    display: grid;
    place-items: center;
    color: var(--text-muted);
  }
  /* Desktop app: as tall as the window, see app.css. */
  :global(html.own-frame) .boot,
  :global(html.own-frame) .shell {
    height: 100%;
  }
  .shell {
    display: grid;
    grid-template-columns: var(--side-w) minmax(0, 1fr) auto;
    grid-template-rows: var(--top-h) minmax(0, 1fr) auto var(--player-h);
    grid-template-areas:
      "side top queue"
      "side main queue"
      "side notice queue"
      "player player player";
    height: calc(100dvh - var(--frame-top, 0px));
  }
  /* Desktop app: the top bar is the title bar, so it spans the queue column too. On Windows and
     Linux the window buttons sit at its right end (see WindowFrame.svelte). On macOS the system's
     buttons sit at the top left, above the sidebar's logo, which moves down for them. */
  @media (min-width: 861px) {
    .shell.framed {
      grid-template-areas:
        "side top top"
        "side main queue"
        "side notice queue"
        "player player player";
    }
    .frame-buttons .top {
      padding-right: calc(24px + 3 * 46px);
    }
    .frame-mac .side {
      padding-top: 30px;
    }
    /* Once the page's title shows in the bar, the search field slides up out of the way, so the
       title only has to keep clear of the right end (update pill, profile, window buttons).
       "/" still focuses the field, which brings it back while it has focus (searchFocused). */
    .top.titled {
      --title-side: 220px;
    }
    .frame-buttons .top.titled {
      --title-side: calc(220px + 3 * 46px);
    }
    .top.titled .search {
      opacity: 0;
      transform: translateY(-12px);
      pointer-events: none;
    }
  }
  .side {
    grid-area: side;
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: 18px 12px;
    border-right: 1px solid var(--line);
  }
  .side a,
  .side .pl.gone {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 9px 12px;
    border-radius: var(--radius-sm);
    color: var(--text-muted);
    text-decoration: none;
    font-weight: 500;
  }
  .side a:hover {
    color: var(--text);
  }
  .side a.active {
    color: var(--text);
    background: var(--surface-1);
  }
  .side .logo {
    color: var(--text);
    font-weight: 650;
    font-size: 1.1rem;
    letter-spacing: -0.01em;
    margin-bottom: 18px;
  }
  .side-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin: 22px 4px 6px 12px;
    color: var(--text-muted);
    font-size: 0.78rem;
    text-transform: uppercase;
    letter-spacing: 0.06em;
  }
  /* The heading is the link to all playlists: no row look, like the text it was. */
  .side .side-head a.side-title {
    display: inline;
    padding: 4px 0;
    background: none;
    font-weight: inherit;
  }
  .side-lists {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    margin: 0 -4px 8px;
    padding: 0 4px;
  }
  /* The playing track's cover, as wide as the sidebar, below the playlists. */
  .side-cover {
    position: relative;
    flex: none;
    margin: 0 -4px;
  }
  .side .side-cover a {
    display: block;
    padding: 0;
    border-radius: var(--radius-sm);
    box-shadow: 0 10px 28px rgb(0 0 0 / 0.3);
  }
  .cover-hide {
    position: absolute;
    top: 8px;
    right: 8px;
    width: 30px;
    height: 30px;
    padding: 0;
    border: 0;
    border-radius: 50%;
    display: grid;
    place-items: center;
    background: rgb(0 0 0 / 0.7);
    color: #fff;
    cursor: pointer;
    opacity: 0;
    transition:
      opacity 0.15s ease,
      transform 0.15s ease;
  }
  .side-cover:hover .cover-hide,
  .cover-hide:focus-visible {
    opacity: 1;
  }
  .cover-hide:hover {
    transform: scale(1.08);
  }
  .side .pl {
    padding: 6px 8px;
    gap: 10px;
    font-weight: 450;
  }
  /* The playlist that is playing (or paused in) now: bold and in the highlight colour. */
  .side .pl.now,
  .side .pl.now .pl-name {
    font-weight: 700;
    color: var(--accent);
  }
  .pl-art {
    width: 32px;
    flex: none;
  }
  .pl-art.fav {
    height: 32px;
    border-radius: 6px;
    display: grid;
    place-items: center;
    color: var(--accent-contrast);
    background: var(--accent);
  }
  .pl-name {
    flex: 1;
    min-width: 0;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .pl-shared {
    color: var(--text-faint);
    display: grid;
  }
  .top {
    grid-area: top;
    position: relative;
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 0 24px;
    /* Room kept free on each side of the centered title: the search field on the left. */
    --title-side: 500px;
  }
  .top-title {
    position: absolute;
    left: 50%;
    max-width: max(0px, calc(100% - 2 * var(--title-side)));
    margin: 0;
    font-weight: 650;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    pointer-events: none;
    opacity: 0;
    transform: translate(-50%, 8px);
    transition:
      opacity 0.3s ease,
      transform 0.3s ease;
  }
  .top-title.shown {
    opacity: 1;
    transform: translate(-50%, 0);
  }
  .search {
    display: flex;
    align-items: center;
    gap: 10px;
    width: min(440px, 100%);
    height: 40px;
    padding: 0 14px;
    border-radius: 20px;
    background: var(--surface-1);
    color: var(--text-muted);
    transition:
      opacity 0.3s ease,
      transform 0.3s ease;
  }
  .search:focus-within {
    outline: 2px solid var(--accent);
    outline-offset: 1px;
  }
  .search input {
    flex: 1;
    border: 0;
    background: none;
    color: var(--text);
    font: inherit;
    outline: none;
    min-width: 0;
    padding: 0;
  }
  .back {
    flex: none;
    margin-left: -8px;
  }
  .top-end {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-left: auto;
  }
  .demo-pill {
    flex: none;
    padding: 4px 10px;
    border-radius: 999px;
    font-size: 0.75rem;
    font-weight: 700;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    color: var(--accent);
    border: 1px solid color-mix(in srgb, var(--accent) 50%, transparent);
    cursor: default;
  }
  .update-pill {
    flex: none;
    padding: 5px 12px;
    border-radius: 999px;
    font-size: 0.8125rem;
    font-weight: 600;
    white-space: nowrap;
    text-decoration: none;
    color: var(--accent);
    background: color-mix(in srgb, var(--accent) 16%, transparent);
  }
  @media (hover: hover) {
    .update-pill:hover {
      background: color-mix(in srgb, var(--accent) 26%, transparent);
    }
  }
  .me {
    width: 34px;
    height: 34px;
    flex: none;
    border-radius: 50%;
    display: grid;
    place-items: center;
    font-weight: 650;
    color: var(--accent-contrast);
    text-decoration: none;
    background: linear-gradient(135deg, var(--accent), color-mix(in srgb, var(--accent) 40%, #6b3fa0));
  }
  .me.active {
    outline: 2px solid var(--text);
    outline-offset: 2px;
  }
  @media (hover: hover) {
    .me:hover {
      outline: 2px solid var(--text);
      outline-offset: 2px;
    }
  }
  .top-logo {
    display: none;
  }
  .content {
    grid-area: main;
    min-height: 0;
    overflow: hidden;
  }
  .queue {
    grid-area: queue;
    min-height: 0;
  }
  .player {
    grid-area: player;
  }
  .tabs {
    display: none;
  }

  /* Narrow desktop windows: beside the queue the page would be too narrow to read (WCAG 1.4.10),
     so the queue lies over its right side. The same widths as in lib/queueOverlay.ts. */
  @media (min-width: 861px) and (max-width: 1279px) {
    .queue {
      grid-area: 2 / 2 / 4 / 3;
      justify-self: end;
      z-index: 5;
      box-shadow: -8px 0 24px rgb(0 0 0 / 0.28);
    }
  }

  @media (max-width: 860px) {
    .shell {
      grid-template-columns: minmax(0, 1fr);
      grid-template-rows: var(--top-h) minmax(0, 1fr) auto var(--player-h) var(--tabs-space);
      grid-template-areas: "top" "main" "notice" "player" "tabs";
    }
    /* The library brings its own top bar that scrolls away with the list. */
    .shell.own-top {
      grid-template-rows: minmax(0, 1fr) auto var(--player-h) var(--tabs-space);
      grid-template-areas: "main" "notice" "player" "tabs";
    }
    .own-top .top {
      display: none;
    }
    .side {
      display: none;
    }
    .top {
      padding: 0 16px;
      /* Logo or back button on the left. */
      --title-side: 130px;
    }
    .top.searching .top-title {
      display: none;
    }
    /* Laid over the page, which keeps the bar's height free at its top (--page-top). */
    .shell.overlay {
      grid-template-areas: "main" "main" "notice" "player" "tabs";
    }
    .overlay .top {
      grid-area: main;
      align-self: start;
      height: var(--top-h);
      z-index: 3;
      transition:
        background-color 0.25s ease,
        box-shadow 0.25s ease;
    }
    .overlay .content {
      --page-top: var(--top-h);
    }
    .overlay .content :global(:is(.page, .scroller)) {
      padding-top: var(--page-top);
    }
    /* WCAG 2.4.11: a link in the bar pushed away by scrolling comes back while it has the focus. */
    .overlay .top:focus-within {
      transform: none !important;
    }
    .overlay .top.solid {
      background: color-mix(in srgb, var(--bg) 96%, transparent);
      backdrop-filter: blur(14px);
      -webkit-backdrop-filter: blur(14px);
      box-shadow: 0 1px 0 var(--line);
    }
    /* See-through bar: the back button is a bubble that reads on any cover. */
    .overlay .back {
      margin-left: -4px;
      color: #fff;
      background: rgb(0 0 0 / 0.38);
      backdrop-filter: blur(8px);
      -webkit-backdrop-filter: blur(8px);
      transition:
        background-color 0.25s ease,
        color 0.25s ease;
    }
    /* Once the page moves, content would show through the bubble: it gets the solid bar's
       background until the bar itself turns solid. */
    .overlay .top.scrolled:not(.solid) .back {
      color: var(--text);
      background: color-mix(in srgb, var(--bg) 96%, transparent);
    }
    .overlay .top.solid .back {
      color: var(--text);
      background: transparent;
      backdrop-filter: none;
      -webkit-backdrop-filter: none;
    }
    /* Phones reach the profile through the tab bar. */
    .me {
      display: none;
    }
    /* Phones: no search field except on the search page (the tab bar leads there). */
    .top:not(.searching) .search {
      display: none;
    }
    .top:not(.searching) .top-logo {
      display: flex;
      align-items: center;
      gap: 8px;
      color: var(--text);
      text-decoration: none;
      font-weight: 650;
      font-size: 1.05rem;
    }
    .queue {
      position: fixed;
      inset: var(--frame-top, 0px) 0 calc(var(--player-h) + var(--tabs-space)) 0;
      z-index: 10;
    }
    .tabs {
      grid-area: tabs;
      display: grid;
      /* One column per tab, all of one width: four, with Entdecken (a server) and without it. */
      grid-auto-flow: column;
      grid-auto-columns: minmax(0, 1fr);
      background: var(--surface-0);
      border-top: 1px solid var(--line);
      padding: 0 var(--safe-right, 0px) env(safe-area-inset-bottom) var(--safe-left, 0px);
    }
    .tabs a {
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 3px;
      font-size: 0.68rem;
      color: var(--text-muted);
      text-decoration: none;
    }
    .tabs a.active {
      color: var(--text);
    }
  }
</style>
