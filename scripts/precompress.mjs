// Writes brotli (.br) and gzip (.gz) copies next to every compressible file of a build, so the
// server sends them as they are instead of compressing on each request. The physics chunk alone
// is about 4 MB of inlined WebAssembly.
//
//   node scripts/precompress.mjs [dir]   (dir defaults to dist)
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { extname, join, relative } from 'node:path';
import { promisify } from 'node:util';
import zlib from 'node:zlib';

const brotli = promisify(zlib.brotliCompress);
const gzip = promisify(zlib.gzip);

const dir = process.argv[2] ?? 'dist';
const compressible = new Set(['.html', '.js', '.mjs', '.css', '.svg', '.json', '.wasm', '.txt']);

const files = (await readdir(dir, { recursive: true, withFileTypes: true }))
  .filter((entry) => entry.isFile() && compressible.has(extname(entry.name)))
  .map((entry) => join(entry.parentPath, entry.name));

const kb = (bytes) => `${(bytes / 1000).toFixed(1)} kB`;

await Promise.all(
  files.map(async (file) => {
    const raw = await readFile(file);
    const [br, gz] = await Promise.all([
      brotli(raw, {
        params: {
          [zlib.constants.BROTLI_PARAM_QUALITY]: zlib.constants.BROTLI_MAX_QUALITY,
          [zlib.constants.BROTLI_PARAM_SIZE_HINT]: raw.length,
        },
      }),
      gzip(raw, { level: zlib.constants.Z_BEST_COMPRESSION }),
    ]);
    // A copy that isn't smaller is no use; the server falls back to the file itself.
    if (br.length < raw.length) await writeFile(`${file}.br`, br);
    if (gz.length < raw.length) await writeFile(`${file}.gz`, gz);
    console.log(`${relative(dir, file)}: ${kb(raw.length)} -> br ${kb(br.length)}, gz ${kb(gz.length)}`);
  }),
);
