import { promisify } from "node:util";
import { crc32, deflateRaw } from "node:zlib";

export interface Packed {
  name: string;
  text: string;
  changedAt: number;
}

const deflate = promisify(deflateRaw);

/** File names that Windows, macOS and Linux all accept, each one different. */
export function fileNames(ending: string) {
  const taken = new Set<string>();
  return (name: string): string => {
    const allowed = name
      // Also the marks that turn text around, which can make a name look like another.
      .replace(/[<>:"/\\|?*\p{Cc}\u200E\u200F\u202A-\u202E\u2066-\u2069]/gu, " ")
      .replace(/\s+/g, " ")
      .replace(/^[ .]+|[ .]+$/g, "")
      .normalize("NFC");
    // Windows keeps these for devices, whatever follows the dot.
    const base = /^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(allowed) ? `_${allowed}` : allowed || "Untitled";
    for (let count = 1; ; count++) {
      const wanted = `${base}${count === 1 ? "" : ` (${count})`}${ending}`;
      if (taken.has(wanted.toLowerCase())) continue;
      taken.add(wanted.toLowerCase());
      return wanted;
    }
  };
}

/** Writes a zip file piece by piece, so that a large account is never in memory as a whole. */
export async function* zip(files: Iterable<Packed>): AsyncGenerator<Uint8Array<ArrayBuffer>> {
  const directory: Buffer<ArrayBuffer>[] = [];
  let written = 0;
  for (const { name, text, changedAt } of files) {
    const [path, plain] = [Buffer.from(name), Buffer.from(text)];
    const packed = await deflate(plain);
    const at = new Date(changedAt);
    // The time zip files have always had knows no time zone. The one after it does.
    const time = Buffer.alloc(9);
    time.write("UT");
    time.writeUInt16LE(5, 2);
    time.writeUInt8(1, 4);
    time.writeInt32LE(Math.floor(changedAt / 1000), 5);

    const facts = Buffer.alloc(26);
    facts.writeUInt16LE(20, 0); // Version 2.0 can open it.
    facts.writeUInt16LE(0x0800, 2); // Names are UTF-8.
    facts.writeUInt16LE(8, 4); // Deflate.
    facts.writeUInt16LE((at.getUTCHours() << 11) | (at.getUTCMinutes() << 5) | (at.getUTCSeconds() >> 1), 6);
    facts.writeUInt16LE(((at.getUTCFullYear() - 1980) << 9) | ((at.getUTCMonth() + 1) << 5) | at.getUTCDate(), 8);
    facts.writeUInt32LE(crc32(plain), 10);
    facts.writeUInt32LE(packed.length, 14);
    facts.writeUInt32LE(plain.length, 18);
    facts.writeUInt16LE(path.length, 22);
    facts.writeUInt16LE(time.length, 24);

    const place = Buffer.alloc(14);
    place.writeUInt32LE(written, 10);
    directory.push(Buffer.concat([Buffer.from("PK\x01\x02\x14\x00", "latin1"), facts, place, path, time]));
    const entry = Buffer.concat([Buffer.from("PK\x03\x04", "latin1"), facts, path, time, packed]);
    written += entry.length;
    yield entry;
  }
  const list = Buffer.concat(directory);
  const end = Buffer.alloc(22);
  end.write("PK\x05\x06", "latin1");
  end.writeUInt16LE(directory.length, 8);
  end.writeUInt16LE(directory.length, 10);
  end.writeUInt32LE(list.length, 12);
  end.writeUInt32LE(written, 16);
  yield Buffer.concat([list, end]);
}
