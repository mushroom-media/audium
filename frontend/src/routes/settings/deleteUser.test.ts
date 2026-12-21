// Deleting an account: asks first; only a "yes" reaches the server.
import { beforeEach, describe, expect, it, vi } from "vitest";

const del = vi.fn(async () => ({}));
class ApiError extends Error {}
vi.mock("../../lib/api", () => ({ del, ApiError }));
const confirmDialog = vi.fn();
const toast = vi.fn();
vi.mock("../../lib/ui.svelte", () => ({ confirmDialog, toast }));

const { deleteUser, removeUser } = await import("./deleteUser");
const bob = { id: 7, username: "bob" };

describe("deleteUser", () => {
  beforeEach(() => {
    del.mockClear();
    toast.mockClear();
    confirmDialog.mockReset();
  });

  it("names the account in the question and deletes it after a yes", async () => {
    confirmDialog.mockResolvedValue(true);
    expect(await deleteUser(bob)).toBe(true);
    expect(confirmDialog.mock.calls[0][0]).toContain("bob");
    expect(del).toHaveBeenCalledWith("/admin/users/7");
  });

  it("does nothing when the admin cancels", async () => {
    confirmDialog.mockResolvedValue(false);
    expect(await deleteUser(bob)).toBe(false);
    expect(del).not.toHaveBeenCalled();
  });

  it("reports the deletion and reloads the list", async () => {
    confirmDialog.mockResolvedValue(true);
    const reload = vi.fn();
    await removeUser(bob, reload);
    expect(reload).toHaveBeenCalledOnce();
    expect(toast.mock.calls[0][0]).toContain("bob");
  });

  it("stays quiet when cancelled and shows the server's message on failure", async () => {
    const reload = vi.fn();
    confirmDialog.mockResolvedValue(false);
    await removeUser(bob, reload);
    expect(toast).not.toHaveBeenCalled();
    confirmDialog.mockResolvedValue(true);
    del.mockRejectedValueOnce(new ApiError("at least one active admin is required"));
    await removeUser(bob, reload);
    expect(toast).toHaveBeenCalledWith("at least one active admin is required");
    expect(reload).not.toHaveBeenCalled();
    del.mockRejectedValueOnce(new Error("x"));
    await removeUser(bob, reload);
    expect(toast).toHaveBeenLastCalledWith("Fehlgeschlagen");
  });
});
