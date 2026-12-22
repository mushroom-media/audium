// Search among playlists: every word of the query must appear, case and accents ignored. The name
// alone counts first; hits that need the description too (a word only appears there) follow.
const fold = (s: string) => s.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();

export function searchPlaylists<T extends { name: string; description?: string | null }>(items: T[], query: string, limit: number): T[] {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const byName: T[] = [];
  const byDescription: T[] = [];
  for (const p of items) {
    const name = fold(p.name);
    if (words.every((w) => name.includes(w))) {
      byName.push(p);
      continue;
    }
    const text = `${name} ${fold(p.description ?? "")}`;
    if (words.every((w) => text.includes(w))) byDescription.push(p);
  }
  return [...byName, ...byDescription].slice(0, limit);
}
