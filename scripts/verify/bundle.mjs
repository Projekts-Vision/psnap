import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const OUT_DIR = path.join(ROOT, '.output', 'chrome-mv3');
const REPORT_PATH = path.join(ROOT, '.output', 'bundle-report.json');

const BUDGETS = {
  totalBytes: 6 * 1024 * 1024, // 6 MiB total unpacked extension
  maxSingleJsBytes: 1.2 * 1024 * 1024, // 1.2 MiB single JS chunk
  maxWasmBytes: 0, // Zero WASM OCR in this release
};

function walk(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full));
    else out.push(full);
  }
  return out;
}

function fmt(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MiB`;
}

if (!fs.existsSync(OUT_DIR)) {
  process.stderr.write(
    `[verify:bundle] Missing ${path.relative(ROOT, OUT_DIR)}. Run "pnpm build" first.\n`,
  );
  process.exit(1);
}

const files = walk(OUT_DIR).map((file) => ({
  file: path.relative(OUT_DIR, file).split(path.sep).join('/'),
  ext: path.extname(file).toLowerCase(),
  bytes: fs.statSync(file).size,
}));

if (files.length === 0) {
  process.stderr.write(
    `[verify:bundle] ${path.relative(ROOT, OUT_DIR)} is empty. Run "pnpm build" first.\n`,
  );
  process.exit(1);
}

let totalBytes = 0;
let jsBytes = 0;
let cssBytes = 0;
let wasmBytes = 0;
let assetBytes = 0;
let largestJs = { file: '', bytes: 0 };

for (const f of files) {
  totalBytes += f.bytes;
  if (f.ext === '.js' || f.ext === '.mjs') {
    jsBytes += f.bytes;
    if (f.bytes > largestJs.bytes) largestJs = f;
  } else if (f.ext === '.css') {
    cssBytes += f.bytes;
  } else if (f.ext === '.wasm') {
    wasmBytes += f.bytes;
  } else {
    assetBytes += f.bytes;
  }
}

const report = {
  generatedAt: new Date().toISOString(),
  fileCount: files.length,
  totalBytes,
  jsBytes,
  cssBytes,
  wasmBytes,
  assetBytes,
  largestJs,
  budgets: BUDGETS,
};

fs.writeFileSync(REPORT_PATH, `${JSON.stringify(report, null, 2)}\n`);

process.stdout.write(
  `[verify:bundle] files=${files.length} total=${fmt(totalBytes)}/${fmt(BUDGETS.totalBytes)} js=${fmt(jsBytes)} css=${fmt(cssBytes)} assets=${fmt(assetBytes)} wasm=${fmt(wasmBytes)} largestJs=${largestJs.file || 'none'}(${fmt(largestJs.bytes)})\n`,
);

const errors = [];
if (totalBytes > BUDGETS.totalBytes) {
  errors.push(`Total bundle ${fmt(totalBytes)} exceeds budget ${fmt(BUDGETS.totalBytes)}`);
}
if (largestJs.bytes > BUDGETS.maxSingleJsBytes) {
  errors.push(
    `Largest JS chunk ${largestJs.file} (${fmt(largestJs.bytes)}) exceeds budget ${fmt(BUDGETS.maxSingleJsBytes)}`,
  );
}
if (wasmBytes > BUDGETS.maxWasmBytes) {
  errors.push(`Unexpected WASM payload ${fmt(wasmBytes)} (zero-OCR policy)`);
}

if (errors.length > 0) {
  for (const e of errors) process.stderr.write(`  - ${e}\n`);
  process.exit(1);
}
