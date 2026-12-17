// What a page showed the last time, kept on this device: a page that needs the server (the
// admin's folder page, the device's folders) starts with that instead of placeholders, and
// replaces it when the fresh answer arrives. Only for what is harmless to show a bit old.

const PREFIX = "audium.last.";

export function readLast<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(PREFIX + key);
    return raw === null ? null : (JSON.parse(raw) as T);
  } catch {
    return null; // private mode, or something unreadable: as if never seen
  }
}

export function writeLast(key: string, value: unknown) {
  try {
    localStorage.setItem(PREFIX + key, JSON.stringify(value));
  } catch {
    /* full or private mode: the page only loads a little slower */
  }
}
