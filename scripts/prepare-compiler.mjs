// Copy the in-browser compiler (@horang-corp/avr-gcc-wasm) into public/avr/,
// keeping only what an Uno sketch can use. The library allowlist is fixed
// here, when the site is built (ARCHITECTURE.md: "Libraries: Servo and Wire").
//
//   node scripts/prepare-compiler.mjs
//
// Output (gitignored):
//   public/avr/tools/*.mjs|*.wasm      cc1plus, avr-as, avr-ld, avr-objcopy
//   public/avr/assets/...              headers, core + library objects, libs
//   public/avr/manifest.json           what to load, with sizes (for progress)
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const pkgDir = join(root, 'node_modules/@horang-corp/avr-gcc-wasm');
const outDir = join(root, 'public/avr');

/** Libraries a sketch may #include, and the objects each one links. */
export const LIBRARIES = {
  Servo: { header: 'Servo.h', objects: ['/objects/lib_Servo.o'] },
  Wire: { header: 'Wire.h', objects: ['/objects/lib_Wire.o', '/objects/lib_twi.o'] },
};

const KEEP_LIBRARY_DIRS = ['/libraries/Servo/', '/arduino/libraries/Wire/'];

function keepHeader(path) {
  if (path.startsWith('/arduino/core/') || path.startsWith('/arduino/variant/')) return true;
  if (path.startsWith('/sysroot/avr/include/avr/io')) {
    // One io<chip>.h per AVR part (28 MB in total); the Uno needs only these.
    const file = path.slice('/sysroot/avr/include/avr/'.length);
    return file === 'io.h' || file === 'iom328p.h';
  }
  if (path.startsWith('/sysroot/')) return true;
  return KEEP_LIBRARY_DIRS.some((dir) => path.startsWith(dir));
}

export const HEADER_PACK = '/headers.pack';
/** Bump when the layout of public/avr/ changes, to force a re-copy. */
const FORMAT = 2;

/**
 * Pack format: u32 LE index length, UTF-8 JSON index [[path, bytes], ...],
 * then every file's bytes in index order. Unpacked by src/compile/pack.ts.
 */
function packFiles(entries) {
  const index = Buffer.from(JSON.stringify(entries.map(([p, b]) => [p, b.byteLength])));
  const head = Buffer.alloc(4);
  head.writeUInt32LE(index.byteLength);
  return Buffer.concat([head, index, ...entries.map(([, b]) => b)]);
}

export function prepareCompiler({ quiet = false } = {}) {
  const pkg = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8'));
  const stamp = join(outDir, 'manifest.json');
  if (existsSync(stamp) && JSON.parse(readFileSync(stamp, 'utf8')).version === pkg.version && JSON.parse(readFileSync(stamp, 'utf8')).format === FORMAT) {
    return JSON.parse(readFileSync(stamp, 'utf8'));
  }

  const upstream = JSON.parse(readFileSync(join(pkgDir, 'assets/manifest.json'), 'utf8'));
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });

  const files = []; // every asset path under assets/, with its size
  const copy = (assetPath) => {
    const from = join(pkgDir, 'assets', assetPath);
    const to = join(outDir, 'assets', assetPath);
    mkdirSync(dirname(to), { recursive: true });
    cpSync(from, to);
    files.push({ path: assetPath, bytes: statSync(from).size });
  };

  // All headers go in one pack file: one request instead of ~370 small ones.
  const headers = upstream.headerFiles.filter(keepHeader);
  const pack = packFiles(headers.map((h) => [h, readFileSync(join(pkgDir, 'assets/fs', h))]));
  mkdirSync(join(outDir, 'assets'), { recursive: true });
  writeFileSync(join(outDir, 'assets', HEADER_PACK.slice(1)), pack);
  files.push({ path: HEADER_PACK, bytes: pack.byteLength });
  const coreObjects = [
    '/objects/core_abi.o',
    ...upstream.objectGroups.base.filter((o) => o.startsWith('/objects/core_')),
  ];
  for (const o of coreObjects) copy(o);
  for (const lib of Object.values(LIBRARIES)) for (const o of lib.objects) copy(o);
  for (const l of upstream.libs) copy(l);
  copy('/ldscripts/avr5.xn');

  const tools = ['cc1plus', 'avr-as', 'avr-ld', 'avr-objcopy'];
  const toolFiles = [];
  mkdirSync(join(outDir, 'tools'), { recursive: true });
  for (const t of tools) {
    for (const ext of ['.mjs', '.wasm']) {
      cpSync(join(pkgDir, 'tools', t + ext), join(outDir, 'tools', t + ext));
      toolFiles.push({ path: `/tools/${t}${ext}`, bytes: statSync(join(pkgDir, 'tools', t + ext)).size });
    }
  }
  cpSync(join(pkgDir, 'THIRD_PARTY_NOTICES.md'), join(outDir, 'THIRD_PARTY_NOTICES.md'));

  const manifest = {
    format: FORMAT,
    package: pkg.name,
    version: pkg.version,
    headers,
    headerPack: HEADER_PACK,
    coreObjects,
    libraries: LIBRARIES,
    libs: upstream.libs,
    ldscript: '/ldscripts/avr5.xn',
    files: [...toolFiles, ...files],
    totalBytes: [...toolFiles, ...files].reduce((n, f) => n + f.bytes, 0),
  };
  writeFileSync(stamp, JSON.stringify(manifest, null, 1));
  if (!quiet) {
    console.log(`prepare-compiler: ${manifest.files.length} files, ${(manifest.totalBytes / 1e6).toFixed(1)} MB -> public/avr/`);
  }
  return manifest;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) prepareCompiler();
