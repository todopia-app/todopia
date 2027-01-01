import { afterEach, describe, expect, it, vi } from 'vitest';
import { LARGEST_PHOTO, LONGEST_SIDE, shrinkPicture } from './shrink';

async function paint(width: number, height: number, draw: (context: CanvasRenderingContext2D) => void = () => {}): Promise<Blob> {
  const canvas = document.createElement('canvas');
  [canvas.width, canvas.height] = [width, height];
  draw(canvas.getContext('2d')!);
  return new Promise((resolve) => canvas.toBlob((blob) => resolve(blob!), 'image/png'));
}
const noise = (context: CanvasRenderingContext2D) => {
  const { width, height } = context.canvas;
  const image = context.createImageData(width, height);
  for (let at = 0; at < image.data.length; at += 65_536) crypto.getRandomValues(image.data.subarray(at, at + 65_536));
  context.putImageData(image, 0, 0);
};

afterEach(() => void vi.restoreAllMocks());

describe('a picture', () => {
  it('gets its longest side shortened and keeps its shape', async () => {
    const { blob, ar } = await shrinkPicture(await paint(2800, 1400));
    const small = await createImageBitmap(blob);
    expect([small.width, small.height, ar, blob.type]).toEqual([LONGEST_SIDE, 700, 2, 'image/webp']);
  });

  it('that is small already keeps its size', async () => {
    const small = await createImageBitmap((await shrinkPicture(await paint(30, 40))).blob);
    expect([small.width, small.height]).toEqual([30, 40]);
  });

  it('is made smaller until the server takes it', async () => {
    const { blob } = await shrinkPicture(await paint(1400, 1400, noise));
    expect(blob.size).toBeLessThanOrEqual(LARGEST_PHOTO);
  });

  it('becomes a JPEG on paper where the browser cannot write WebP', async () => {
    const toBlob = HTMLCanvasElement.prototype.toBlob;
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function (this: HTMLCanvasElement, done, type, quality) {
      toBlob.call(this, done, type === 'image/webp' ? 'image/png' : type, quality);
    });
    const { blob } = await shrinkPicture(await paint(10, 10));
    expect(blob.type).toBe('image/jpeg');
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d')!;
    context.drawImage(await createImageBitmap(blob), 0, 0);
    expect([...context.getImageData(5, 5, 1, 1).data]).toEqual([255, 255, 255, 255]);
  });

  it('that is not a picture is refused', async () => {
    await expect(shrinkPicture(new Blob(['text'], { type: 'text/plain' }))).rejects.toThrow();
    const picture = await paint(1, 1);
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((done) => done(null));
    await expect(shrinkPicture(picture)).rejects.toThrow('could not be written');
  });
});
