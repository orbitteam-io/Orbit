/** Orbit Charm v1. The board sends one 20 ms Opus packet per frame. The browser sends PCM at 24 kHz. */
const RATE = 24_000;
export function wave24(pcm: Buffer): Buffer {
  const h = Buffer.alloc(44);
  h.write("RIFF");
  h.writeUInt32LE(36 + pcm.length, 4);
  h.write("WAVEfmt ", 8);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20);
  h.writeUInt16LE(1, 22);
  h.writeUInt32LE(RATE, 24);
  h.writeUInt32LE(RATE * 2, 28);
  h.writeUInt16LE(2, 32);
  h.writeUInt16LE(16, 34);
  h.write("data", 36);
  h.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([h, pcm]);
}

function page(serial: number, seq: number, flags: number, end: number, packets: Buffer[]) {
  const lace: number[] = [];
  for (const packet of packets) {
    let n = packet.length;
    while (n >= 255) {
      lace.push(255);
      n -= 255;
    }
    lace.push(n);
  }
  if (lace.length > 255) throw new Error("page too large");
  const h = Buffer.alloc(27);
  h.write("OggS");
  h[5] = flags;
  h.writeBigUInt64LE(BigInt(end), 6);
  h.writeUInt32LE(serial, 14);
  h.writeUInt32LE(seq, 18);
  h[26] = lace.length;
  const data = Buffer.concat([h, Buffer.from(lace), ...packets]);
  let crc = 0;
  for (const byte of data) {
    crc ^= byte << 24;
    for (let i = 0; i < 8; i++) crc = (crc << 1) ^ (crc >>> 31 ? 0x04c11db7 : 0);
  }
  data.writeUInt32LE(crc >>> 0, 22);
  return data;
}

/** RFC 7845. Granules count 48 kHz samples independent of capture rate. No cross-page packets. */
export function oggOpus(packets: Buffer[], serial = crypto.getRandomValues(new Uint32Array(1))[0] ?? 1) {
  const header = Buffer.alloc(19);
  header.write("OpusHead");
  header[8] = 1;
  header[9] = 1;
  header.writeUInt16LE(312, 10);
  header.writeUInt32LE(16_000, 12); // Original microphone rate. Ogg granules remain at 48 kHz.
  const tags = Buffer.alloc(21);
  tags.write("OpusTags");
  tags.writeUInt32LE(5, 8);
  tags.write("Orbit", 12);
  const pages = [page(serial, 0, 2, 0, [header]), page(serial, 1, 0, 0, [tags])];
  for (let i = 0; i < packets.length; i += 25) {
    const n = Math.min(packets.length, i + 25);
    pages.push(page(serial, pages.length, n === packets.length ? 4 : 0, 960 * n, packets.slice(i, n)));
  }
  return Buffer.concat(pages);
}

/** A single mono 20 ms Opus frame. Refuse other TOC durations rather than undercounting usage. */
export function validPacket(p: Buffer) {
  const toc = p[0] ?? 0;
  const cfg = toc >> 3;
  return (
    p.length >= 1 &&
    p.length <= 1276 &&
    !(toc & 7) &&
    (cfg < 12 ? cfg % 4 === 1 : cfg < 16 ? cfg % 2 === 1 : cfg % 4 === 3)
  );
}
