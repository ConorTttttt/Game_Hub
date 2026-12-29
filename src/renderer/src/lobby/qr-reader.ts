import jsQR from 'jsqr';

/** Large enough for any code that fills a good part of the picture, and quick to read. */
const MAX_SIZE = 1000;

/** The text of a QR code in a picture or video frame, if there is one. */
export function readQrCode(
  picture: CanvasImageSource,
  width: number,
  height: number,
): string | undefined {
  if (!width || !height) return undefined;
  const scale = Math.min(1, MAX_SIZE / Math.max(width, height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const context = canvas.getContext('2d', { willReadFrequently: true })!;
  // A transparent picture would otherwise be black on black.
  context.fillStyle = 'white';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(picture, 0, 0, canvas.width, canvas.height);
  const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
  return jsQR(data, canvas.width, canvas.height)?.data || undefined;
}

export async function readQrFile(file: Blob): Promise<string | undefined> {
  const picture = await createImageBitmap(file);
  try {
    return readQrCode(picture, picture.width, picture.height);
  } finally {
    picture.close();
  }
}
