// Adding a folder of the device (deviceFolders.ts): permission, the folder dialog, the library.
import { beforeEach, describe, expect, it, vi } from "vitest";

const calls: string[] = [];
let permitted = true;
let folder: string | null = "/storage/1234-ABCD/Musik";
let failWith: unknown = null;

vi.mock("./localSource", () => ({
  mayReadMusic: async () => permitted,
  pickFolder: async () => {
    calls.push("pick_folder");
    if (failWith === "dialog") throw "unsupported:provider";
    return folder;
  },
  folderError: (e: unknown) => `folder:${String(e)}`,
  local: async (command: string, args?: { path: string }) => {
    calls.push(`${command}:${args?.path ?? ""}`);
    if (failWith === "add") throw "overlaps:/music";
    return 1;
  },
}));

const { addAndScan, addFolder } = await import("./deviceFolders");

beforeEach(() => {
  calls.length = 0;
  permitted = true;
  folder = "/storage/1234-ABCD/Musik";
  failWith = null;
});

describe("addAndScan", () => {
  it("scans after a folder was added, and says nothing", async () => {
    const scan = vi.fn(async () => {});
    expect(await addAndScan(scan)).toBeUndefined();
    expect(scan).toHaveBeenCalledOnce();
  });

  it("scans nothing when no folder came, and hands over what to say", async () => {
    const scan = vi.fn(async () => {});
    folder = null;
    expect(await addAndScan(scan)).toBe("");
    permitted = false;
    expect(await addAndScan(scan)).toContain("Zugriff auf Musik");
    expect(scan).not.toHaveBeenCalled();
  });
});

describe("addFolder", () => {
  it("adds the folder the dialog gave, wherever it is", async () => {
    expect(await addFolder()).toEqual({ added: true });
    expect(calls).toEqual(["pick_folder", "add_root:/storage/1234-ABCD/Musik"]);
  });

  it("asks for nothing more when reading music is refused, and says why", async () => {
    permitted = false;
    const result = await addFolder();
    expect(result).toMatchObject({ added: false });
    expect(result.added === false && result.problem).toContain("Zugriff auf Musik");
    expect(calls).toEqual([]);
  });

  it("is no problem when the dialog is closed", async () => {
    folder = null;
    expect(await addFolder()).toEqual({ added: false, problem: "" });
    expect(calls).toEqual(["pick_folder"]);
  });

  it("explains a place without a path and a folder the library refuses", async () => {
    failWith = "dialog";
    expect(await addFolder()).toEqual({ added: false, problem: "folder:unsupported:provider" });
    failWith = "add";
    expect(await addFolder()).toEqual({ added: false, problem: "folder:overlaps:/music" });
  });
});
