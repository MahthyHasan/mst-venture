export const MAX_IMAGE_BYTES = 3 * 1024 * 1024;

export interface DetectedImage {
  contentType: 'image/jpeg' | 'image/png' | 'image/webp';
  extension: '.jpg' | '.png' | '.webp';
}

const startsWith = (data: Uint8Array, bytes: number[], offset = 0) =>
  bytes.every((byte, index) => data[offset + index] === byte);

/**
 * Identifies an image from its first bytes, never from the file name or the
 * type the browser claims. Anything else, such as SVG or a program, is refused.
 */
export function detectImage(data: Uint8Array): DetectedImage | undefined {
  if (startsWith(data, [0xff, 0xd8, 0xff])) {
    return { contentType: 'image/jpeg', extension: '.jpg' };
  }
  if (startsWith(data, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    return { contentType: 'image/png', extension: '.png' };
  }
  // WebP is "RIFF", four size bytes, then "WEBP".
  if (
    startsWith(data, [0x52, 0x49, 0x46, 0x46]) &&
    startsWith(data, [0x57, 0x45, 0x42, 0x50], 8)
  ) {
    return { contentType: 'image/webp', extension: '.webp' };
  }
  return undefined;
}
