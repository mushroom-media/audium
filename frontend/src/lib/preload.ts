// An image fetched ahead, so a view swaps to it only once it is there: until then the one before
// stays, and skipping through tracks quickly never shows empty layers fading in and out.

type Loader = { onload: ((e: Event) => unknown) | null; onerror: ((e: Event) => unknown) | null; src: string };

/** Starts loading `url`; `done` runs once it has loaded (not when it fails: the caller keeps
 * what it shows). The returned function cancels, for a newer url that took over meanwhile. */
export function whenLoaded(url: string, done: () => void, make: () => Loader = () => new Image()): () => void {
  const img = make();
  let live = true;
  img.onload = () => live && done();
  img.onerror = () => {};
  img.src = url;
  return () => {
    live = false;
    img.onload = null;
    img.onerror = null;
  };
}
