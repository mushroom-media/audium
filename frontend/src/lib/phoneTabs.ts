// Phones with a server have one tab for search and Entdecken: Entdecken has the search field at its
// top, which opens the search page (whose back arrow leads back). Wide windows and the device's own
// music (no Entdecken there) keep the separate tab "Suche".

const DISCOVER_PAGES = ["auto", "genres", "neverHeard", "discoverBrowse"];

/** The tabs of the bar: without "Suche" when search and Entdecken are one. */
export function tabsFor<T extends { name: string }>(nav: readonly T[], merged: boolean): T[] {
  return merged ? nav.filter((n) => n.name !== "search") : [...nav];
}

/** Whether the tab Entdecken is the current one: its pages, and the search when it is part of it. */
export function discoverActive(route: string, merged: boolean): boolean {
  return DISCOVER_PAGES.includes(route) || (merged && route === "search");
}

/** Where the search page's back arrow leads: to Entdecken when it is part of it, else no arrow. */
export function searchBack(route: string, merged: boolean): string | undefined {
  return merged && route === "search" ? "/discover" : undefined;
}
