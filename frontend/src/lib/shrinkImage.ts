// Photos straight from a phone camera are large; the server keeps at most 600 px of a cover anyway.
// For playlist covers (CoverPicker) and album covers (AlbumCoverMenu).
export const MAX_UPLOAD_PX = 1200;

/** The image scaled down to MAX_UPLOAD_PX as a JPEG, or the file itself when it is small enough
 * or the browser cannot read it (the server knows more formats and says what is wrong). */
export async function shrinkImage(file: File): Promise<Blob> {
  try {
    const img = await createImageBitmap(file);
    const scale = Math.min(1, MAX_UPLOAD_PX / Math.max(img.width, img.height));
    if (scale === 1 && file.size < 2_000_000) return file;
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(img.width * scale);
    canvas.height = Math.round(img.height * scale);
    canvas.getContext("2d")!.drawImage(img, 0, 0, canvas.width, canvas.height);
    return await new Promise((resolve) => canvas.toBlob((b) => resolve(b ?? file), "image/jpeg", 0.9));
  } catch {
    return file;
  }
}
