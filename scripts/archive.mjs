// Reading and writing .zip and .tar.gz with nothing but Node. The same files give the same
// archive, byte for byte, on every system.
//
// A file is { name, data, mode }: where it is in the archive, its bytes, and who may do what.

import { crc32, deflateRawSync, gunzipSync, gzipSync, inflateRawSync } from 'node:zlib';

// ---- zip --------------------------------------------------------------------------------------

const UTF8_NAMES = 0x0800;
const MADE_ON_UNIX = 3 << 8;

/** The time as zip keeps it: two seconds are the smallest step, and years begin in 1980. */
function zipTime(time) {
  const [year, month, day, hour, minute, second] = time.toISOString().split(/\D/).map(Number);
  return [(hour << 11) | (minute << 5) | (second >> 1), ((Math.max(year, 1980) - 1980) << 9) | (month << 5) | day];
}

/**
 * @param {{ name: string, data: Buffer, mode: number }[]} files
 * @param {Date} time
 */
export function writeZip(files, time) {
  const [clock, date] = zipTime(time);
  const parts = [];
  const list = [];
  let at = 0;
  for (const { name, data, mode } of files) {
    const title = Buffer.from(name);
    const packed = deflateRawSync(data, { level: 9 });
    const small = packed.length < data.length;
    const body = small ? packed : data;
    // What both the head of the file and the list at the end say about it.
    const about = Buffer.alloc(26);
    about.writeUInt16LE(20, 0); // the version it takes to unpack
    about.writeUInt16LE(UTF8_NAMES, 2);
    about.writeUInt16LE(small ? 8 : 0, 4);
    about.writeUInt16LE(clock, 6);
    about.writeUInt16LE(date, 8);
    about.writeUInt32LE(crc32(data), 10);
    about.writeUInt32LE(body.length, 14);
    about.writeUInt32LE(data.length, 18);
    about.writeUInt16LE(title.length, 22);
    parts.push(Buffer.from('PK\x03\x04', 'latin1'), about, title, body);

    const line = Buffer.alloc(46);
    line.write('PK\x01\x02', 'latin1');
    line.writeUInt16LE(MADE_ON_UNIX | 20, 4);
    about.copy(line, 6);
    line.writeUInt32LE(((0o100000 | mode) << 16) >>> 0, 38);
    line.writeUInt32LE(at, 42);
    list.push(line, title);
    at += 4 + about.length + title.length + body.length;
  }
  const names = Buffer.concat(list);
  const end = Buffer.alloc(22);
  end.write('PK\x05\x06', 'latin1');
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(names.length, 12);
  end.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, names, end]);
}

/** @returns {Generator<{ name: string, mode: number, read: () => Buffer }>} */
export function* readZip(zip) {
  const end = zip.lastIndexOf(Buffer.from('PK\x05\x06', 'latin1'));
  if (end < 0) throw new Error('This is not a zip file.');
  let at = zip.readUInt32LE(end + 16);
  for (let left = zip.readUInt16LE(end + 10); left > 0; left -= 1) {
    const [method, size, title, extra, comment] = [zip.readUInt16LE(at + 10), zip.readUInt32LE(at + 20), zip.readUInt16LE(at + 28), zip.readUInt16LE(at + 30), zip.readUInt16LE(at + 32)];
    const head = zip.readUInt32LE(at + 42);
    const sum = zip.readUInt32LE(at + 16);
    const name = zip.toString('utf8', at + 46, at + 46 + title);
    yield {
      name, mode: (zip.readUInt32LE(at + 38) >>> 16) & 0o777,
      read() {
        const from = head + 30 + zip.readUInt16LE(head + 26) + zip.readUInt16LE(head + 28);
        const body = zip.subarray(from, from + size);
        const data = method === 0 ? body : inflateRawSync(body);
        if (crc32(data) !== sum) throw new Error(`${name} is damaged.`);
        return data;
      },
    };
    at += 46 + title + extra + comment;
  }
}

// ---- tar --------------------------------------------------------------------------------------

const BLOCK = 512;
const octal = (number, length) => `${number.toString(8).padStart(length - 1, '0')}\0`;

/**
 * @param {{ name: string, data: Buffer, mode: number }[]} files
 * @param {Date} time
 */
export function writeTarGz(files, time) {
  const parts = [];
  for (const { name, data, mode } of files) {
    if (Buffer.byteLength(name) > 100) throw new Error(`The name is too long for a tar file: ${name}`);
    const head = Buffer.alloc(BLOCK);
    head.write(name, 0);
    head.write(octal(mode, 8), 100);
    head.write(octal(0, 8), 108); // owned by root, whoever packed it
    head.write(octal(0, 8), 116);
    head.write(octal(data.length, 12), 124);
    head.write(octal(Math.floor(time.getTime() / 1000), 12), 136);
    head.write('        ', 148); // the sum is made with spaces in its own place
    head.write('0', 156); // a plain file
    head.write('ustar\x0000', 257, 'latin1');
    head.write(`${head.reduce((sum, byte) => sum + byte, 0).toString(8).padStart(6, '0')}\0 `, 148);
    parts.push(head, data, Buffer.alloc((BLOCK - (data.length % BLOCK)) % BLOCK));
  }
  parts.push(Buffer.alloc(2 * BLOCK));
  const packed = gzipSync(Buffer.concat(parts), { level: 9 });
  packed[9] = 255; // which system packed it: "unknown", or it would differ
  return packed;
}

/** @returns {Generator<{ name: string, mode: number, read: () => Buffer }>}  plain files only */
export function* readTarGz(packed) {
  const tar = gunzipSync(packed);
  const text = (from, length) => tar.toString('utf8', from, from + length).replace(/\0.*$/s, '');
  for (let at = 0; at + BLOCK <= tar.length && tar[at] !== 0;) {
    const size = Number.parseInt(text(at + 124, 12).trim() || '0', 8);
    const prefix = text(at + 345, 155);
    const from = at + BLOCK;
    if (tar[at + 156] === 0x30 || tar[at + 156] === 0) yield { name: `${prefix ? `${prefix}/` : ''}${text(at, 100)}`, mode: Number.parseInt(text(at + 100, 8), 8) & 0o777, read: () => tar.subarray(from, from + size) };
    at = from + Math.ceil(size / BLOCK) * BLOCK;
  }
}
