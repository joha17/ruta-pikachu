// Reducir fotos antes de guardarlas o subirlas.

/** Reduce una foto a máx. `max` px y la guarda como JPEG (o la deja igual si ya es pequeña). */
export async function shrink(file: Blob, max = 1600, quality = 0.88, small = 1.5e6): Promise<Blob> {
  try {
    const bmp = await createImageBitmap(file);
    const s = Math.min(1, max / Math.max(bmp.width, bmp.height));
    if (s === 1 && file.size < small) return file;
    const cv = document.createElement('canvas');
    cv.width = Math.round(bmp.width * s);
    cv.height = Math.round(bmp.height * s);
    cv.getContext('2d')!.drawImage(bmp, 0, 0, cv.width, cv.height);
    return await new Promise<Blob>((r) => cv.toBlob((b) => r(b ?? file), 'image/jpeg', quality));
  } catch {
    return file;
  }
}
