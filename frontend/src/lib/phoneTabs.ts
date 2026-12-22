// Phones with a server have one tab for search and Entdecken: Entdecken has the search field at its
// top, which opens the search page (whose back arrow leads back). Wide windows and the device's own
// music (no Entdecken there) keep the separate tab "Suche".

const DISCOVER_PAGES = ["auto", "genres", "neverHeard", "discoverBrowse"];

/** The tabs of the bar. When search and Entdecken are one, that tab is called "Suche" (its label and
 * icon) and sits in the second place, where the search tab was, but leads to Entdecken. */
export function tabsFor<T extends { name: string; path: string }>(nav: readonly T[], merged: boolean): T[] {
  if (!merged) return [...nav];
  const discover = nav.find((n) => n.name === "discover");
  return nav.flatMap((n) => {
    if (n.name === "discover") return [];
    if (n.name === "search" && discover) return [{ ...n, name: discover.name, path: discover.path }];
    return [n];
  });
}

/** Whether the tab Entdecken is the current one: its pages, and the search when it is part of it. */
export function discoverActive(route: string, merged: boolean): boolean {
  return DISCOVER_PAGES.includes(route) || (merged && route === "search");
}

/** Where the search page's back arrow leads: to Entdecken when it is part of it, else no arrow. */
export function searchBack(route: string, merged: boolean): string | undefined {
  return merged && route === "search" ? "/discover" : undefined;
}
