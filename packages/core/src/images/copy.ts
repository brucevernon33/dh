import sharp from 'sharp';
import { ValidationError } from '../errors.ts';

export const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
const FORMATS = ['png', 'jpeg', 'webp'];
const SIZE = 256;

/**
 * Makes a small WebP copy. A new copy has no location data and no other hidden data (rule 26.8).
 * The content of the file gives its format, not its name (rule 26.6).
 */
export async function makeCopy(content: Buffer, fit: 'cover' | 'contain'): Promise<Buffer> {
  if (content.length === 0 || content.length > MAX_IMAGE_BYTES) {
    throw new ValidationError('Use an image of less than 2 MB.');
  }
  try {
    const image = sharp(content, { limitInputPixels: 40_000_000, failOn: 'error' });
    const { format } = await image.metadata();
    if (!FORMATS.includes(format)) throw new Error('format');
    return await image
      .rotate()
      .resize(SIZE, SIZE, { fit, background: { r: 0, g: 0, b: 0, alpha: 0 } })
      .webp({ quality: 82 })
      .toBuffer();
  } catch {
    throw new ValidationError('Use a correct PNG, JPEG or WebP image.');
  }
}
