// A tap that closes a sheet or menu must not also press what lies under it. The menu closes on
// "pointerdown", the click that follows lands on the page behind (a track row: it starts playing).
// This eats that one click.

/** How long after the touch the click may still come; later ones are meant. */
export const SWALLOW_MS = 600;

/** Eats the next click anywhere (capturing, before the page sees it), once; gives up after SWALLOW_MS. */
export function swallowNextClick(target: EventTarget = document): void {
  const stop = () => {
    clearTimeout(timer);
    target.removeEventListener("click", eat, { capture: true });
  };
  const eat = (e: Event) => {
    e.stopPropagation();
    e.preventDefault();
    stop();
  };
  const timer = setTimeout(stop, SWALLOW_MS);
  target.addEventListener("click", eat, { capture: true });
}
