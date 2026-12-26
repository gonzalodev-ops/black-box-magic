/**
 * Engine v3 — Normalización de la foto antes de mandarla al modelo
 *
 * El modelo de decisión rechaza fotos grandes: con una foto de 1600×1200 tal
 * como sale del celular responde `400 Invalid image dimensions`, y con una de
 * 1086×1448 sí trabaja. El límite no es la proporción sino el lado largo (o el
 * total de píxeles): 1448 pasa, 1600 no.
 *
 * La página del MVP ya reduce la foto en el navegador, así que el problema no
 * se veía desde ahí; pero quien mande el archivo original por la API se topa
 * con el 502. Por eso la reducción se hace también aquí, del lado del servidor,
 * antes de cada llamada al modelo:
 *
 * - se aplica la orientación EXIF y se tira el EXIF (el JPEG de WhatsApp suele
 *   venir rotado por metadato, no por píxeles);
 * - si el lado largo pasa de `MAX_IMAGE_EDGE`, se reduce sin deformar y sin
 *   ampliar;
 * - siempre se re-codifica a JPEG, así el modelo recibe un archivo limpio.
 *
 * El tope es 1280: es el mismo que usa la página y deja margen bajo el punto
 * donde el modelo empezó a fallar (entre 1448 y 1600).
 */

import sharp from 'sharp';

/** Lado largo máximo que se manda al modelo. */
export const MAX_IMAGE_EDGE = 1280;

/** Calidad del JPEG que recibe el modelo: la misma que usa la página. */
const JPEG_QUALITY = 82;

export interface NormalizedImage {
  imageBase64: string;
  mimeType: 'image/jpeg';
  width: number;
  height: number;
  /** `true` cuando hubo que reducir la foto. */
  resized: boolean;
}

/**
 * Deja la foto lista para el modelo: orientada, sin EXIF y con el lado largo
 * dentro del tope. Lanza si el archivo no se puede decodificar como imagen.
 */
export async function normalizeImage(imageBase64: string): Promise<NormalizedImage> {
  const input = Buffer.from(imageBase64, 'base64');
  if (input.length === 0) throw new Error('La foto viene vacía.');

  // `rotate()` sin argumentos aplica la orientación del EXIF y la quita.
  const oriented = sharp(input, { failOn: 'none' }).rotate();
  const metadata = await oriented.metadata();
  const width = metadata.width ?? 0;
  const height = metadata.height ?? 0;
  if (width === 0 || height === 0) throw new Error('La foto no tiene dimensiones legibles.');

  // `resize` con los dos lados en el tope y `fit: inside` limita el lado largo
  // sin importar cómo venga la foto; `withoutEnlargement` deja intacta la que
  // ya cabe. No se calcula a mano porque la rotación cambia cuál lado es el
  // largo, y sharp rota antes de redimensionar.
  const pipeline = oriented.resize({
    width: MAX_IMAGE_EDGE,
    height: MAX_IMAGE_EDGE,
    fit: 'inside',
    withoutEnlargement: true,
  });

  // `jpeg()` re-codifica: el EXIF del original no llega al modelo.
  const output = await pipeline.jpeg({ quality: JPEG_QUALITY, mozjpeg: true }).toBuffer();
  const finalMeta = await sharp(output).metadata();

  const finalWidth = finalMeta.width ?? width;
  const finalHeight = finalMeta.height ?? height;
  return {
    imageBase64: output.toString('base64'),
    mimeType: 'image/jpeg',
    width: finalWidth,
    height: finalHeight,
    resized: Math.max(finalWidth, finalHeight) < Math.max(width, height),
  };
}
