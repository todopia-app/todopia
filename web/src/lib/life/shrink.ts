/** The longest side of a kept picture. */
export const LONGEST_SIDE = 1400;
/** The server takes 1.5 MB. */
export const LARGEST_PHOTO = 1_500_000;

export interface SmallPicture {
  blob: Blob;
  /** Width divided by height. */
  ar: number;
}

/** Makes a picture small enough to keep and to send. Rejects when the file is not a picture the browser can read. */
export async function shrinkPicture(file: Blob): Promise<SmallPicture> {
  const picture = await createImageBitmap(file, { imageOrientation: 'from-image' });
  const ar = picture.width / picture.height;
  try {
    let side = LONGEST_SIDE;
    let quality = 0.82;
    for (;;) {
      const blob = await draw(picture, side, quality);
      if (blob.size <= LARGEST_PHOTO) return { blob, ar };
      side *= 0.8;
      quality = Math.max(0.5, quality - 0.1);
    }
  } finally {
    picture.close();
  }
}

async function draw(picture: ImageBitmap, side: number, quality: number): Promise<Blob> {
  const scale = Math.min(1, side / Math.max(picture.width, picture.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(picture.width * scale));
  canvas.height = Math.max(1, Math.round(picture.height * scale));
  const context = canvas.getContext('2d')!;
  context.drawImage(picture, 0, 0, canvas.width, canvas.height);

  const webp = await encode(canvas, 'image/webp', quality);
  if (webp.type === 'image/webp') return webp;
  // Safari cannot write WebP. JPEG has no transparency, so what was see-through becomes paper.
  context.globalCompositeOperation = 'destination-over';
  context.fillStyle = '#fff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  return encode(canvas, 'image/jpeg', quality);
}

const encode = (canvas: HTMLCanvasElement, type: string, quality: number): Promise<Blob> =>
  new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('The picture could not be written'))), type, quality));
