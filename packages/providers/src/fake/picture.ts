import { deflateSync } from "node:zlib";
import { aspectRatio, type ImageAspect } from "../images";

type Rgb = [number, number, number];

/** CRC-32 (the PNG polynomial, reflected), one table for every chunk. */
const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  let value = n;
  for (let bit = 0; bit < 8; bit++) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  return value >>> 0;
});

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = (CRC_TABLE[(crc ^ byte) & 0xff] as number) ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

/** A PNG chunk: data length, four-letter type, data, then the CRC of type and data. */
function chunk(type: string, data: Uint8Array): Uint8Array {
  const bytes = new Uint8Array(data.length + 12);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, data.length);
  bytes.set(
    Array.from(type, (letter) => letter.charCodeAt(0)),
    4,
  );
  bytes.set(data, 8);
  view.setUint32(data.length + 8, crc32(bytes.subarray(4, data.length + 8)));
  return bytes;
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** An 8-bit RGB PNG from its rows, each already led by its filter byte (0). */
function encodePng(width: number, height: number, rows: Uint8Array): Uint8Array {
  const header = new Uint8Array(13);
  const view = new DataView(header.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  header.set([8, 2, 0, 0, 0], 8);
  const parts = [
    Uint8Array.from(PNG_SIGNATURE),
    chunk("IHDR", header),
    chunk("IDAT", new Uint8Array(deflateSync(rows))),
    chunk("IEND", new Uint8Array(0)),
  ];
  const png = new Uint8Array(parts.reduce((size, part) => size + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    png.set(part, offset);
    offset += part.length;
  }
  return png;
}

/** A text's FNV-1a hash, unsigned 32-bit. */
function fnv1a(text: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193) >>> 0;
  return hash >>> 0;
}

/** A colour from hue (degrees), saturation and lightness (0 to 1), as RGB bytes. */
function fromHsl(hue: number, saturation: number, lightness: number): Rgb {
  const amount = saturation * Math.min(lightness, 1 - lightness);
  const channel = (n: number) => {
    const k = (n + hue / 30) % 12;
    return Math.round((lightness - amount * Math.max(-1, Math.min(k - 3, Math.min(9 - k, 1)))) * 255);
  };
  return [channel(0), channel(8), channel(4)];
}

/** `from` moved toward `to` by `t`. */
const blend = (from: number[], to: number[], t: number) =>
  from.map((value, i) => Math.round(value + ((to[i] ?? 0) - value) * t));

/** The landscape's parts for one seed and size: sky, sun, two hills. */
function sceneOf(seed: number, width: number, height: number) {
  const hue = seed % 360;
  const second = (hue + 30 + ((seed >>> 9) % 90)) % 360;
  return {
    skyTop: fromHsl(hue, 0.65, 0.82),
    skyBottom: fromHsl(second, 0.55, 0.6),
    sun: fromHsl((hue + 180) % 360, 0.85, 0.72),
    farHill: fromHsl(second, 0.35, 0.45),
    nearHill: fromHsl((second + 20) % 360, 0.45, 0.3),
    sunX: width * (0.25 + ((seed >>> 3) % 50) / 100),
    sunY: height * (0.22 + ((seed >>> 5) % 20) / 100),
    sunRadius: Math.min(width, height) * 0.14,
    phase: ((seed >>> 13) % 628) / 100,
  };
}

/**
 * The fake's picture (ADR 0197 tests): a small valid PNG in the aspect asked, the same for the same prompt and index.
 * It is a landscape coloured by the prompt (a sky in a gradient, a sun, two hills), so a canvas in a test or in a
 * local run without keys shows something pleasant, and each prompt looks like its own.
 */
export function fakeImagePng(prompt: string, aspect: ImageAspect = "1:1", index = 0): Uint8Array {
  const ratio = aspectRatio(aspect);
  const longSide = 96;
  const width = ratio >= 1 ? longSide : Math.max(1, Math.round(longSide * ratio));
  const height = ratio >= 1 ? Math.max(1, Math.round(longSide / ratio)) : longSide;
  const scene = sceneOf(fnv1a(`${prompt}#${index}`), width, height);
  const stride = 1 + width * 3;
  const rows = new Uint8Array(height * stride);
  for (let y = 0; y < height; y++) {
    rows[y * stride] = 0;
    for (let x = 0; x < width; x++) {
      let colour = blend(scene.skyTop, scene.skyBottom, y / Math.max(1, height - 1));
      const fromSun = Math.hypot(x - scene.sunX, y - scene.sunY);
      if (fromSun < scene.sunRadius + 1) {
        colour = blend(colour, scene.sun, Math.max(0, Math.min(1, scene.sunRadius + 1 - fromSun)));
      }
      const across = x / width;
      const farEdge = height * (0.62 + 0.07 * Math.sin(across * Math.PI * 2 + scene.phase));
      if (y >= farEdge) colour = scene.farHill;
      const nearEdge = height * (0.78 + 0.06 * Math.sin(across * Math.PI * 3 + scene.phase * 1.7));
      if (y >= nearEdge)
        colour = blend(scene.nearHill, scene.skyBottom, (y - nearEdge) / Math.max(1, height - nearEdge) / 3);
      rows.set(colour, y * stride + 1 + x * 3);
    }
  }
  return encodePng(width, height, rows);
}
