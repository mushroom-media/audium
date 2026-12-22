// The line about the popularity of the tracks under the source "Ähnliche Künstler" (Einstellungen >
// Radio & Mixe): how many percent of the tracks have a value, and how many are still to ask.
import { t } from "./i18n.svelte";

export function popularityLine(known: number, pending: number): string {
  const percent = Math.min(100, Math.max(0, Math.round(known)));
  const base = t("Beliebtheit für {n} % der Titel bekannt", { n: percent });
  if (pending <= 0) return `${base}.`;
  return `${base}, ${t("{n} Titel noch nicht abgefragt", { n: pending })}.`;
}
