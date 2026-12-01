import { detectImage } from './image.js';

const bytes = (...values: number[]) => Uint8Array.from(values);
const ascii = (text: string) => Uint8Array.from(Buffer.from(text, 'latin1'));

describe('detectImage', () => {
  it('knows a JPEG, a PNG and a WebP by their first bytes', () => {
    expect(detectImage(bytes(0xff, 0xd8, 0xff, 0xe0, 0, 0x10))).toMatchObject({
      contentType: 'image/jpeg',
      extension: '.jpg',
    });
    expect(
      detectImage(bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0)),
    ).toMatchObject({ contentType: 'image/png', extension: '.png' });
    expect(
      detectImage(ascii('RIFF\u0010\u0000\u0000\u0000WEBPVP8 ')),
    ).toMatchObject({
      contentType: 'image/webp',
      extension: '.webp',
    });
  });

  it.each([
    [
      'an SVG, which can carry scripts',
      ascii('<svg xmlns="http://www.w3.org/2000/svg"/>'),
    ],
    ['a Windows program', ascii('MZ\u0090\u0000\u0003')],
    ['HTML', ascii('<html><script>alert(1)</script>')],
    [
      'a RIFF file that is not WebP',
      ascii('RIFF\u0010\u0000\u0000\u0000WAVEfmt '),
    ],
    ['a text file named like an image', ascii('hello')],
    ['an empty file', new Uint8Array()],
  ])('refuses %s', (_label, data) => {
    expect(detectImage(data)).toBeUndefined();
  });
});
