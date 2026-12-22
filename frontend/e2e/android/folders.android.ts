// The device's own music from any folder (ticket "Android: Musikordner frei wählen"): the folder
// dialog itself is a system screen Playwright cannot drive, so these tests start where it ends,
// with the path the plugin hands over (FolderPath.kt has its unit tests). What they check in the
// real app: the library reads a folder of the internal storage and one of a memory card (the
// emulator has a virtual one) by path with only the permission to read audio, refuses overlapping
// folders, and keeps the tracks of a folder that is not there.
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

/** The id of the emulator's virtual memory card (1234-ABCD), or null if the emulator has none. */
function memoryCard(device: AndroidDevice): string | null {
  return adb(device, "shell", "sm", "list-volumes", "public").match(/mounted\s+([0-9A-Fa-f]{4}-[0-9A-Fa-f]{4})/)?.[1] ?? null;
}

/** A command of the app's local library, called as the page does (frontend/src/lib/localSource.ts). */
const local = <T>(page: Page, command: string, args?: Record<string, unknown>) =>
  page.evaluate(
    ([c, a]) =>
      (window as unknown as { __TAURI_INTERNALS__: { invoke(c: string, a?: unknown): Promise<unknown> } }).__TAURI_INTERNALS__.invoke(
        `local_${c}`,
        a,
      ) as Promise<T>,
    [command, args] as const,
  );

const rejection = (page: Page, command: string, args: Record<string, unknown>) =>
  local(page, command, args).then(
    () => "",
    (e) => String(e),
  );

/** The scan runs in the background: waits until it is over and returns the number of tracks. */
async function scanned(page: Page): Promise<number> {
  await local(page, "scan");
  await expect.poll(async () => (await local<{ scanning: boolean }>(page, "status")).scanning, { message: "the scan to end" }).toBe(false);
  return (await local<{ tracks: number }>(page, "status")).tracks;
}

async function allowAudio(device: AndroidDevice) {
  // Only the audio permission, as the app asks for it first; the pictures stay refused.
  await device.shell(`pm grant ${PKG} android.permission.READ_MEDIA_AUDIO`);
  await device.shell(`pm grant ${PKG} android.permission.READ_EXTERNAL_STORAGE`).catch(() => {});
}

test("a folder of the internal storage is read by path, and the library is not written to", async ({ device, app: { page } }) => {
  await allowAudio(device);
  const dir = "/storage/emulated/0/Music/audium-e2e-intern";
  await device.shell(`mkdir -p ${dir}`);
  await device.push(wav(), `${dir}/a.wav`);
  const before = adb(device, "shell", "ls", "-la", dir);
  await local(page, "add_root", { path: dir });
  expect(await scanned(page)).toBe(1);
  expect(adb(device, "shell", "ls", "-la", dir), "the music folder is only read").toBe(before);
});

test("a folder of the memory card is read by path", async ({ device, app: { page } }) => {
  const card = memoryCard(device);
  test.skip(!card, "this emulator has no memory card: delete the AVD audium-e2e so run.mjs makes it with one");
  await allowAudio(device);
  const dir = `/storage/${card}/Musik/audium-e2e-karte`;
  await device.shell(`mkdir -p ${dir}`);
  await device.push(wav(), `${dir}/a.wav`);
  await local(page, "add_root", { path: dir });
  expect(await scanned(page)).toBe(1);
  const roots = await local<{ path: string; reachable: boolean }[]>(page, "roots");
  expect(roots).toEqual([expect.objectContaining({ path: dir, reachable: true })]);
});

test("several folders at once, overlapping ones are refused, and a folder that is gone keeps its tracks", async ({ device, app: { page } }) => {
  await allowAudio(device);
  const base = "/storage/emulated/0/Music/audium-e2e-mehrere";
  for (const name of ["eins", "zwei"]) {
    await device.shell(`mkdir -p ${base}/${name}`);
    await device.push(wav(), `${base}/${name}/a.wav`);
  }
  await local(page, "add_root", { path: `${base}/eins` });
  await local(page, "add_root", { path: `${base}/zwei` });
  expect(await local<unknown[]>(page, "roots")).toHaveLength(2);
  expect(await rejection(page, "add_root", { path: base })).toContain("overlaps:");
  expect(await rejection(page, "add_root", { path: `${base}/eins` })).toBe("");
  expect(await scanned(page)).toBe(2);

  // The folder "zwei" is not there (as with a card taken out): its tracks stay, and it says so.
  await device.shell(`rm -r ${base}/zwei`);
  expect(await scanned(page)).toBe(2);
  const roots = await local<{ path: string; reachable: boolean }[]>(page, "roots");
  expect(roots.map((r) => [r.path.split("/").pop(), r.reachable])).toEqual([
    ["eins", true],
    ["zwei", false],
  ]);
});
