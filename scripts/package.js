/* Boy, It's Mobile — packager.
 *
 * Zips the contents of extension/ into dist/boy-its-mobile-<version>.zip, so
 * the archive unpacks straight into a folder that "Load unpacked" accepts.
 *
 * Writes the ZIP by hand on top of Node's zlib rather than shelling out to
 * `zip`, so it behaves identically on a maintainer's machine and in CI, and
 * still needs nothing installed. File timestamps are fixed, which makes the
 * build reproducible: the same source always produces a byte-identical zip.
 *
 *   node scripts/package.js
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { crc32 } = require('./icons.js');

const root = path.join(__dirname, '..');
const src = path.join(root, 'extension');
const outDir = path.join(root, 'dist');

// A fixed DOS timestamp (1 Jan 2020, 00:00) keeps builds reproducible.
const DOS_TIME = 0;
const DOS_DATE = ((2020 - 1980) << 9) | (1 << 5) | 1;

function collect(dir, prefix = '') {
  const entries = [];
  for (const item of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    if (item.name.startsWith('.')) continue; // no .DS_Store, no dotfiles
    const rel = prefix + item.name;
    if (item.isDirectory()) {
      entries.push({ name: `${rel}/`, dir: true, data: Buffer.alloc(0) });
      entries.push(...collect(path.join(dir, item.name), `${rel}/`));
    } else {
      entries.push({ name: rel, dir: false, data: fs.readFileSync(path.join(dir, item.name)) });
    }
  }
  return entries;
}

function zip(entries) {
  const chunks = [];
  const central = [];
  let offset = 0;

  for (const entry of entries) {
    const name = Buffer.from(entry.name, 'utf8');
    const store = entry.dir;
    const compressed = store ? Buffer.alloc(0) : zlib.deflateRawSync(entry.data, { level: 9 });
    // Never let "compression" make a file bigger.
    const useDeflate = !store && compressed.length < entry.data.length;
    const body = useDeflate ? compressed : entry.data;
    const method = useDeflate ? 8 : 0;
    const crc = crc32(entry.data);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);   // local file header signature
    local.writeUInt16LE(20, 4);           // version needed
    local.writeUInt16LE(0, 6);            // flags
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(DOS_TIME, 10);
    local.writeUInt16LE(DOS_DATE, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(entry.data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);           // extra length

    chunks.push(local, name, body);

    const dirEntry = Buffer.alloc(46);
    dirEntry.writeUInt32LE(0x02014b50, 0); // central directory signature
    dirEntry.writeUInt16LE(20, 4);         // version made by
    dirEntry.writeUInt16LE(20, 6);         // version needed
    dirEntry.writeUInt16LE(0, 8);
    dirEntry.writeUInt16LE(method, 10);
    dirEntry.writeUInt16LE(DOS_TIME, 12);
    dirEntry.writeUInt16LE(DOS_DATE, 14);
    dirEntry.writeUInt32LE(crc, 16);
    dirEntry.writeUInt32LE(body.length, 20);
    dirEntry.writeUInt32LE(entry.data.length, 24);
    dirEntry.writeUInt16LE(name.length, 28);
    dirEntry.writeUInt16LE(0, 30);         // extra
    dirEntry.writeUInt16LE(0, 32);         // comment
    dirEntry.writeUInt16LE(0, 34);         // disk number
    dirEntry.writeUInt16LE(0, 36);         // internal attrs
    dirEntry.writeUInt32LE(store ? 0x10 : 0, 38); // external attrs: directory bit
    dirEntry.writeUInt32LE(offset, 42);
    central.push(dirEntry, name);

    offset += local.length + name.length + body.length;
  }

  const centralBuf = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);        // end of central directory
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralBuf.length, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(0, 20);                // comment length

  return Buffer.concat([...chunks, centralBuf, end]);
}

const version = JSON.parse(fs.readFileSync(path.join(src, 'manifest.json'), 'utf8')).version;
const entries = collect(src);
const archive = zip(entries);

fs.mkdirSync(outDir, { recursive: true });
const file = path.join(outDir, `boy-its-mobile-${version}.zip`);
fs.writeFileSync(file, archive);

const files = entries.filter((e) => !e.dir).length;
console.log(`${path.relative(root, file)}`);
console.log(`  ${files} files, ${(archive.length / 1024).toFixed(0)} KB`);
