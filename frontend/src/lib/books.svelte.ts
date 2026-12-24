// The audiobooks page's data: the books started ("Weiterhören") and all books, a page at a time.

import { get, type Album, type Page } from "./api";
import type { ContinueItem } from "./audiobook";

export const BOOKS_PAGE = 60;

export class Books {
  items = $state<Album[]>([]);
  total = $state<number | null>(null);
  started = $state<ContinueItem[] | null>(null);
  failed = $state(false);
  loading = $state(false);

  get more(): boolean {
    return this.total !== null && this.items.length < this.total;
  }

  async loadStarted(signal?: AbortSignal) {
    this.started = await get<ContinueItem[]>("/audiobooks/continue", undefined, signal).catch(() => []);
  }

  async loadMore(signal?: AbortSignal) {
    if (this.loading) return;
    this.loading = true;
    try {
      const page = await get<Page<Album>>("/albums", { kind: "audiobook", sort: "title", offset: this.items.length, limit: BOOKS_PAGE }, signal);
      this.items = [...this.items, ...page.items];
      this.total = page.total ?? this.items.length;
    } catch (e) {
      if ((e as Error)?.name !== "AbortError") this.failed = true;
    } finally {
      this.loading = false;
    }
  }
}
