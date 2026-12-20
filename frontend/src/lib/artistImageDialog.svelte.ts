// What the artist picture dialog (ArtistImage.svelte) does: loads where the picture comes from and
// carries out what the admin chooses, one thing at a time.
import { get, type ArtistImageState } from "./api";
import { removeArtistImage, searchArtistImageAgain, uploadArtistImage } from "./artistImage";
import "./i18n/en.artistImages";
import { t } from "./i18n.svelte";
import { shrinkImage } from "./shrinkImage";
import { confirmDialog } from "./ui.svelte";

export class ArtistImageDialog {
  current = $state<ArtistImageState | null>(null);
  failed = $state(false);
  busy = $state(false);

  constructor(
    readonly id: number,
    readonly name: string,
  ) {
    get<ArtistImageState>(`/artists/${id}/image`).then(
      (s) => (this.current = s),
      () => (this.failed = true),
    );
  }

  private async apply(run: () => Promise<ArtistImageState | null>) {
    this.busy = true;
    this.current = (await run()) ?? this.current;
    this.busy = false;
  }

  /** The admin's own picture: scaled down in the browser, the server keeps at most 600 px anyway. */
  upload = (file: File) => this.apply(async () => uploadArtistImage(this.id, await shrinkImage(file)));

  searchAgain = () => this.apply(() => searchArtistImageAgain(this.id));

  /** Asks first: the lookup stops for this artist. */
  remove = async () => {
    const ok = await confirmDialog(
      t("Künstlerbild entfernen?"),
      t(
        "Das Bild von {name} wird entfernt und es wird keins mehr gesucht. Eine Datei artist.jpg im Musikordner bleibt unberührt, wird aber nicht mehr gezeigt.",
        { name: this.name },
      ),
      t("Entfernen"),
    );
    if (ok) await this.apply(() => removeArtistImage(this.id));
  };
}
