/** Long receipts need the height; the model itself uses about 2.5 megapixels at most. */
const MAX_SIDE_PX = 2600;
const MAX_PIXELS = 2_600_000;
const JPEG_QUALITY = 0.8;

async function loadImage(file: File): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return img;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** The photo as a JPEG data URL, small enough to send; null when the browser cannot open it. */
export async function toReceiptImage(file: File): Promise<string | null> {
  try {
    const img = await loadImage(file);
    const { naturalWidth: width, naturalHeight: height } = img;
    const scale = Math.min(1, MAX_SIDE_PX / Math.max(width, height), Math.sqrt(MAX_PIXELS / (width * height)));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));

    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.fillStyle = '#ffffff'; // JPEG has no transparency
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', JPEG_QUALITY);
  } catch {
    return null;
  }
}
