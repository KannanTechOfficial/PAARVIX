/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

// A small tar (ustar) writer and reader, enough for Paarvix backups: regular files only.
// Written here instead of adding a dependency; any tar tool can open the result.

import { createReadStream, createWriteStream, mkdirSync } from 'node:fs';
import { dirname, join, normalize, sep } from 'node:path';
import type { Readable, Writable } from 'node:stream';

const BLOCK = 512;

function octal(value: number, width: number): string {
  return value.toString(8).padStart(width - 1, '0') + '\0';
}

function header(name: string, size: number, mtime: Date): Buffer {
  const h = Buffer.alloc(BLOCK, 0);
  let prefix = '';
  let base = name;
  if (Buffer.byteLength(name) > 100) {
    const cut = name.lastIndexOf('/', 155);
    if (cut <= 0 || Buffer.byteLength(name.slice(cut + 1)) > 100) throw new Error(`Path too long for a backup: ${name}`);
    prefix = name.slice(0, cut);
    base = name.slice(cut + 1);
  }
  h.write(base, 0, 100, 'utf8');
  h.write(octal(0o644, 8), 100, 'ascii');
  h.write(octal(0, 8), 108, 'ascii');
  h.write(octal(0, 8), 116, 'ascii');
  h.write(octal(size, 12), 124, 'ascii');
  h.write(octal(Math.floor(mtime.getTime() / 1000), 12), 136, 'ascii');
  h.fill(' ', 148, 156); // checksum field counts as spaces while summing
  h.write('0', 156, 'ascii');
  h.write('ustar\0', 257, 'ascii');
  h.write('00', 263, 'ascii');
  h.write(prefix, 345, 155, 'utf8');
  let sum = 0;
  for (const b of h) sum += b;
  h.write(octal(sum, 7) + ' ', 148, 'ascii');
  return h;
}

function write(out: Writable, chunk: Buffer): Promise<void> {
  return new Promise((resolve, reject) => {
    if (out.write(chunk)) resolve();
    else {
      const onDrain = () => {
        out.off('error', onError);
        resolve();
      };
      const onError = (e: Error) => {
        out.off('drain', onDrain);
        reject(e);
      };
      out.once('drain', onDrain);
      out.once('error', onError);
    }
  });
}

/** Writes entries one after another into a stream (usually a gzip stream). */
export class TarWriter {
  constructor(private readonly out: Writable) {}

  async addBuffer(name: string, data: Buffer, mtime = new Date()) {
    await write(this.out, header(name, data.length, mtime));
    await write(this.out, data);
    const pad = (BLOCK - (data.length % BLOCK)) % BLOCK;
    if (pad) await write(this.out, Buffer.alloc(pad, 0));
  }

  async addFile(name: string, path: string, size: number, mtime = new Date()) {
    await write(this.out, header(name, size, mtime));
    for await (const chunk of createReadStream(path)) await write(this.out, chunk as Buffer);
    const pad = (BLOCK - (size % BLOCK)) % BLOCK;
    if (pad) await write(this.out, Buffer.alloc(pad, 0));
  }

  async finish() {
    await write(this.out, Buffer.alloc(BLOCK * 2, 0));
    await new Promise<void>((resolve, reject) => this.out.end((err?: Error | null) => (err ? reject(err) : resolve())));
  }
}

/** Refuses absolute paths and "..", so a crafted backup cannot write outside the folder it is unpacked into. */
export function safeJoin(root: string, name: string): string {
  const clean = normalize(name).replace(/^([/\\])+/, '');
  if (clean.split(/[/\\]/).includes('..')) throw new Error(`Unsafe path in backup: ${name}`);
  const full = join(root, clean);
  if (!full.startsWith(root + sep) && full !== root) throw new Error(`Unsafe path in backup: ${name}`);
  return full;
}

/**
 * Reads a tar stream and calls onEntry for each regular file. Each file is written to disk under root
 * (when root is given) or collected in memory (when it is small and wanted, like the manifest).
 */
export async function readTar(
  input: Readable,
  opts: { root?: string; keepInMemory?: (name: string) => boolean; stopAfter?: (name: string) => boolean },
  onEntry: (name: string, size: number, data?: Buffer) => void,
): Promise<void> {
  let buf: Buffer = Buffer.alloc(0);
  type Entry = { name: string; size: number; left: number; pad: number; out?: Writable; parts?: Buffer[] };
  let current: Entry | null = null;

  const closeOut = (out: Writable) => new Promise<void>((resolve, reject) => out.end((err?: Error | null) => (err ? reject(err) : resolve())));

  for await (const chunk of input) {
    buf = buf.length ? Buffer.concat([buf, chunk as Buffer]) : (chunk as Buffer);
    for (;;) {
      if (current) {
        if (current.left > 0) {
          if (!buf.length) break;
          const take = Math.min(current.left, buf.length);
          const part = buf.subarray(0, take);
          if (current.out) await write(current.out, Buffer.from(part));
          if (current.parts) current.parts.push(Buffer.from(part));
          current.left -= take;
          buf = buf.subarray(take);
          if (current.left > 0) break;
        }
        if (buf.length < current.pad) break;
        buf = buf.subarray(current.pad);
        if (current.out) await closeOut(current.out);
        const done = current;
        current = null;
        onEntry(done.name, done.size, done.parts ? Buffer.concat(done.parts) : undefined);
        if (opts.stopAfter?.(done.name)) {
          input.destroy();
          return;
        }
        continue;
      }
      if (buf.length < BLOCK) break;
      const h = buf.subarray(0, BLOCK);
      buf = buf.subarray(BLOCK);
      if (h.every((b) => b === 0)) continue; // end-of-archive blocks
      const str = (start: number, len: number) => h.subarray(start, start + len).toString('utf8').replace(/\0.*$/s, '');
      const prefix = str(345, 155);
      const name = (prefix ? `${prefix}/` : '') + str(0, 100);
      const size = parseInt(str(124, 12).trim() || '0', 8);
      const type = String.fromCharCode(h[156] || 48);
      const pad = (BLOCK - (size % BLOCK)) % BLOCK;
      const entry: Entry = { name, size, left: size, pad };
      if (type === '0') {
        if (opts.keepInMemory?.(name)) entry.parts = [];
        else if (opts.root) {
          const path = safeJoin(opts.root, name);
          mkdirSync(dirname(path), { recursive: true });
          entry.out = createWriteStream(path);
        }
      }
      current = entry;
    }
  }
}
