// What the audiobook player keeps besides the queue: the chapters of the current track, the sleep
// timer, and the saving of the place. Started once by the app (startBook).

import { get } from "./api";
import { chapterEnd, SAVE_EVERY_MS, savePlace, type Chapter } from "./audiobook";
import { player } from "./player.svelte";
import { SleepTimer, type SleepChoice } from "./sleepTimer";

export const book = $state({ chapters: [] as Chapter[], sleep: "off" as SleepChoice, left: null as number | null });

const timer = new SleepTimer(
  {
    position: () => player.position,
    trackId: () => player.current?.id ?? null,
    // A track without chapters is its own chapter.
    chapterEnd: () => chapterEnd(book.chapters, player.position) ?? player.duration,
    pause: () => player.pause(),
  },
  () => {
    book.sleep = timer.choice;
    book.left = timer.left;
  },
);

/** The sleep timer's select: its value is what is set. */
export function pickSleep(e: Event) {
  timer.set((e.currentTarget as HTMLSelectElement).value as SleepChoice);
}

export const cancelSleep = () => timer.cancel();

/** Loads the chapters of a track into `book`; none when it has none or the request fails. */
export async function loadChapters(id: number | undefined, signal?: AbortSignal) {
  book.chapters = [];
  if (id === undefined) return;
  book.chapters = await get<Chapter[]>(`/tracks/${id}/chapters`, undefined, signal).catch(() => []);
}

export function startBook(): () => void {
  return $effect.root(() => {
    // The chapters of the track that plays (a book only).
    $effect(() => {
      const ctrl = new AbortController();
      void loadChapters(player.audiobook ? player.current?.id : undefined, ctrl.signal);
      return () => ctrl.abort();
    });
    // The place is saved every few seconds while the book plays, and when it stops.
    $effect(() => {
      if (!player.audiobook) {
        timer.cancel();
        return;
      }
      if (!player.playing) {
        void savePlace();
        return;
      }
      const every = setInterval(() => void savePlace(), SAVE_EVERY_MS);
      return () => clearInterval(every);
    });
  });
}
