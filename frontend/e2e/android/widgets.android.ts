// The home screen widgets of the device (ticket "Widgets ohne Server"): a widget lives in the
// plugin's Kotlin code and reads an extract of the library that the app keeps beside it
// (app/src-tauri/src/local/widgets.rs, LocalLibrary.kt). Widgets themselves are on the launcher,
// outside the WebView, so these tests check what the real app hands them: that the extract is
// where the plugin looks (the app's data folder, `local/widgets.json`), and that a playlist made in
// the page is in it with the files to play.
import type { AndroidDevice, Page } from "@playwright/test";
import { adb, expect, PKG, test } from "./app";

/** A tenth of a second of silence as a WAV file. */
function wav(): Buffer {
  const data = 4410 * 2;
  const b = Buffer.alloc(44 + data);
  b.write("RIFF", 0);
  b.writeUInt32LE(36 + data, 4);
  b.write("WAVEfmt ", 8);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(44100, 24);
  b.writeUInt32LE(88200, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write("data", 36);
  b.writeUInt32LE(data, 40);
  return b;
}

interface Extract {
  version: number;
  ready: boolean;
  tracks: number;
  covers: string;
  playlists: { id: number; name: string; tracks: { title: string; path: string }[] }[];
  albums: unknown[];
}

/** The extract as the plugin reads it: from the app's data folder (the debug build allows `run-as`). */
const extract = (device: AndroidDevice): Extract => JSON.parse(adb(device, "shell", "run-as", PKG, "cat", "local/widgets.json"));

/** A request to the app's library, as the page makes it (frontend/src/lib/localSource.ts). */
const request = <T>(page: Page, method: string, path: string, body: unknown = null) =>
  page.evaluate(
    ([m, p, b]) =>
      (window as unknown as { __TAURI_INTERNALS__: { invoke(c: string, a?: unknown): Promise<unknown> } }).__TAURI_INTERNALS__.invoke("local_request", {
        method: m,
        path: p,
        params: {},
        body: b,
      }) as Promise<T>,
    [method, path, body] as const,
  );

const local = (page: Page, command: string, args?: Record<string, unknown>) =>
  page.evaluate(
    ([c, a]) =>
      (window as unknown as { __TAURI_INTERNALS__: { invoke(c: string, a?: unknown): Promise<unknown> } }).__TAURI_INTERNALS__.invoke(`local_${c}`, a),
    [command, args] as const,
  );

test("the app keeps the widgets' extract where the plugin reads it, with a playlist's files", async ({ device, app: { page } }) => {
  await device.shell(`pm grant ${PKG} android.permission.READ_MEDIA_AUDIO`);
  await device.shell(`pm grant ${PKG} android.permission.READ_EXTERNAL_STORAGE`).catch(() => {});
  const dir = "/storage/emulated/0/Music/audium-e2e-widgets";
  await device.shell(`mkdir -p ${dir}`);
  await device.push(wav(), `${dir}/a.wav`);

  // No folder yet: the extract is there (written at the start) and says the device is not set up.
  expect(extract(device)).toMatchObject({ version: 1, ready: false, tracks: 0, playlists: [] });

  await local(page, "add_root", { path: dir });
  await local(page, "scan");
  await expect.poll(async () => ((await local(page, "status")) as { scanning: boolean }).scanning, { message: "the scan to end" }).toBe(false);
  await expect.poll(() => extract(device).tracks, { message: "the extract after the scan" }).toBe(1);
  expect(extract(device).ready).toBe(true);

  // A playlist made in the page is in the extract at once, with the file to play.
  const ids = await request<number[]>(page, "GET", "/tracks/ids");
  await request(page, "POST", "/playlists", { name: "E2E Widgets", track_ids: ids });
  const list = extract(device);
  expect(list.playlists.map((p) => p.name)).toEqual(["E2E Widgets"]);
  expect(list.playlists[0].tracks).toHaveLength(1);
  expect(list.playlists[0].tracks[0].path).toMatch(/audium-e2e-widgets\/a\.wav$/);
  expect(list.covers).toMatch(/\/local\/covers$/);
});
