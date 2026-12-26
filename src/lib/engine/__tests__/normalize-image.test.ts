import { describe, expect, it } from 'vitest';
import sharp from 'sharp';
import { MAX_IMAGE_EDGE, normalizeImage } from '@/lib/engine/normalize-image';

/**
 * Las fotos del cliente llegan así: JPEG de WhatsApp, 1600×1200, con el EXIF
 * del teléfono. Con ese archivo el modelo de decisión responde
 * `400 Invalid image dimensions`; con la misma foto reducida, no.
 */
async function fotoDeWhatsApp(): Promise<string> {
  const buffer = await sharp({
    create: { width: 1600, height: 1200, channels: 3, background: { r: 120, g: 130, b: 140 } },
  })
    .withMetadata({ orientation: 6, exif: { IFD0: { Make: 'TestPhone', Model: 'WhatsApp' } } })
    .jpeg({ quality: 90 })
    .toBuffer();
  return buffer.toString('base64');
}

describe('normalizeImage', () => {
  it('reduce una foto de WhatsApp al lado largo máximo y le quita el EXIF', async () => {
    const original = await fotoDeWhatsApp();
    const before = await sharp(Buffer.from(original, 'base64')).metadata();
    expect(Math.max(before.width ?? 0, before.height ?? 0)).toBe(1600);
    expect(before.orientation).toBe(6);

    const out = await normalizeImage(original);
    const after = await sharp(Buffer.from(out.imageBase64, 'base64')).metadata();

    expect(out.resized).toBe(true);
    expect(out.mimeType).toBe('image/jpeg');
    expect(Math.max(after.width ?? 0, after.height ?? 0)).toBeLessThanOrEqual(MAX_IMAGE_EDGE);
    // La orientación se aplicó a los píxeles: 1600×1200 con orientation 6 queda
    // vertical (1200 de ancho × 1600 de alto) y luego se reduce a 1280 de alto.
    expect(after.width).toBe(960);
    expect(after.height).toBe(MAX_IMAGE_EDGE);
    expect(after.orientation).toBeUndefined();
    expect(after.exif).toBeUndefined();
  });

  it('no agranda ni toca una foto que ya cabe', async () => {
    const small = await sharp({
      create: { width: 800, height: 600, channels: 3, background: { r: 10, g: 20, b: 30 } },
    })
      .jpeg({ quality: 90 })
      .toBuffer();

    const out = await normalizeImage(small.toString('base64'));
    expect(out.resized).toBe(false);
    expect(out.width).toBe(800);
    expect(out.height).toBe(600);
  });

  it('rechaza algo que no es una imagen', async () => {
    const basura = Buffer.from('esto no es un jpeg').toString('base64');
    await expect(normalizeImage(basura)).rejects.toThrow();
  });
});
