import { ApiError, del } from "../../lib/api";
import { t } from "../../lib/i18n.svelte";
import { confirmDialog, toast } from "../../lib/ui.svelte";

type Account = { id: number; username: string };

/** Asks first, then deletes. Resolves false when the admin cancels; errors from the server are thrown. */
export async function deleteUser(user: Account): Promise<boolean> {
  const ok = await confirmDialog(
    t("Konto „{name}“ löschen?", { name: user.username }),
    t(
      "Das Konto und alle seine Daten werden unwiderruflich gelöscht: Playlists, Favoriten, Verlauf, Geräte, App-Passwörter und Anmeldungen. Mit anderen geteilte Playlists dieses Kontos verschwinden bei den anderen ebenfalls.",
    ),
    t("Konto löschen"),
  );
  if (!ok) return false;
  await del(`/admin/users/${user.id}`);
  return true;
}

/** The button of a row: asks, deletes, tells the result. `reload` refreshes the list after a deletion. */
export async function removeUser(user: Account, reload: () => void): Promise<void> {
  try {
    if (await deleteUser(user)) {
      toast(t("Konto „{name}“ gelöscht", { name: user.username }));
      reload();
    }
  } catch (e) {
    toast(e instanceof ApiError ? e.message : t("Fehlgeschlagen"));
  }
}
