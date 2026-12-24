import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const OUT_DIR = path.join(ROOT, '.output', 'chrome-mv3');
const MANIFEST_PATH = path.join(OUT_DIR, 'manifest.json');
const ARTIFACTS_DIR = path.join(ROOT, 'release-artifacts');
const STORE_ASSETS_DIR = path.join(ROOT, 'docs', 'release', 'store-assets');
const MAX_ZIP_BYTES = 4 * 1024 * 1024; // 4 MiB compressed budget

const REQUIRED_DOCS = [
  'README.md',
  'PRIVACY.md',
  'LICENSE',
  'THIRD_PARTY_NOTICES.md',
  'CHANGELOG.md',
  'docs/permissions/permissions.md',
  'docs/release/chrome-web-store-listing.md',
];

function walkFiles(dir) {
  if (!fs.existsSync(dir)) return [];
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) results.push(...walkFiles(full));
    else results.push(full);
  }
  return results;
}

function sha256File(filePath) {
  const hash = crypto.createHash('sha256');
  hash.update(fs.readFileSync(filePath));
  return hash.digest('hex');
}

function toPosix(p) {
  return p.split(path.sep).join('/');
}

const errors = [];
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const version = String(pkg.version ?? '');
if (!/^\d+\.\d+\.\d+$/.test(version)) {
  errors.push(`Invalid package.json version "${version}"`);
}

const zipFilename = `p-snap-${version}-chrome.zip`;
const zipPath = path.join(ROOT, '.output', zipFilename);

if (!fs.existsSync(MANIFEST_PATH) || !fs.existsSync(zipPath)) {
  process.stdout.write('[release:prepare] Missing build or ZIP; running "pnpm run zip"...\n');
  const res = spawnSync('pnpm', ['run', 'zip'], {
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
  if (res.status !== 0) {
    process.stderr.write('[release:prepare] "pnpm run zip" failed.\n');
    process.exit(1);
  }
}

if (!fs.existsSync(MANIFEST_PATH)) {
  errors.push(`Missing built manifest: ${toPosix(path.relative(ROOT, MANIFEST_PATH))}`);
} else {
  const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
  if (manifest.version !== version) {
    errors.push(`Version mismatch: manifest=${manifest.version} vs package.json=${version}`);
  }
  if (Array.isArray(manifest.content_scripts) && manifest.content_scripts.length === 0) {
    errors.push('Built manifest.json contains empty content_scripts: []');
  }
  if (manifest.options_ui?.open_in_tab !== true) {
    errors.push('Built manifest.json must set options_ui.open_in_tab = true');
  }
  if (Array.isArray(manifest.host_permissions) && manifest.host_permissions.length > 0) {
    errors.push(`Unexpected blanket host_permissions: [${manifest.host_permissions.join(', ')}]`);
  }
  const csp = String(manifest.content_security_policy?.extension_pages ?? '');
  if (!csp.includes("script-src 'self'") || /unsafe-eval|unsafe-inline/i.test(csp)) {
    errors.push(`Weak or invalid MV3 CSP: "${csp}"`);
  }
  for (const size of ['16', '32', '48', '128']) {
    const iconRel = manifest.icons?.[size];
    if (!iconRel || !fs.existsSync(path.join(OUT_DIR, iconRel))) {
      errors.push(`Missing required extension icon ${size}x${size} (${iconRel ?? 'unset'})`);
    }
  }
}

const outFiles = walkFiles(OUT_DIR);
for (const file of outFiles) {
  const ext = path.extname(file).toLowerCase();
  const rel = toPosix(path.relative(OUT_DIR, file));
  if (ext === '.map') {
    errors.push(`Unexpected sourcemap in production build: ${rel}`);
  }
  if (ext === '.wasm') {
    errors.push(`Unexpected WASM binary in production build (zero-OCR policy): ${rel}`);
  }
}

if (!fs.existsSync(zipPath)) {
  errors.push(`Missing production ZIP: ${toPosix(path.relative(ROOT, zipPath))}`);
} else {
  const zipBytes = fs.statSync(zipPath).size;
  if (zipBytes === 0) {
    errors.push(`Production ZIP is empty: ${zipFilename}`);
  } else if (zipBytes > MAX_ZIP_BYTES) {
    errors.push(`Production ZIP ${zipBytes} B exceeds budget ${MAX_ZIP_BYTES} B`);
  }
}

for (const doc of REQUIRED_DOCS) {
  const full = path.join(ROOT, doc);
  if (!fs.existsSync(full) || fs.statSync(full).size === 0) {
    errors.push(`Missing or empty required release doc: ${doc}`);
  }
}

if (errors.length > 0) {
  process.stderr.write(`[release:prepare] FAILED (${errors.length} issues):\n`);
  for (const err of errors) process.stderr.write(`  - ${err}\n`);
  process.exit(1);
}

fs.mkdirSync(ARTIFACTS_DIR, { recursive: true });
const targetZipPath = path.join(ARTIFACTS_DIR, zipFilename);
fs.copyFileSync(zipPath, targetZipPath);
const zipSha256 = sha256File(targetZipPath);
const zipBytes = fs.statSync(targetZipPath).size;

const storeAssets = fs.existsSync(STORE_ASSETS_DIR)
  ? fs
      .readdirSync(STORE_ASSETS_DIR)
      .filter((f) => /\.(png|webp|jpg|jpeg)$/i.test(f))
      .sort()
      .map((name) => {
        const full = path.join(STORE_ASSETS_DIR, name);
        return {
          file: toPosix(path.relative(ROOT, full)),
          bytes: fs.statSync(full).size,
          sha256: sha256File(full),
        };
      })
  : [];

const docChecksums = REQUIRED_DOCS.map((rel) => {
  const full = path.join(ROOT, rel);
  return {
    file: rel,
    bytes: fs.statSync(full).size,
    sha256: sha256File(full),
  };
});

const releaseManifest = {
  name: pkg.name,
  version,
  generatedAt: new Date().toISOString(),
  zip: {
    file: zipFilename,
    bytes: zipBytes,
    sha256: zipSha256,
  },
  unpackedFileCount: outFiles.length,
  storeAssets,
  docs: docChecksums,
};

fs.writeFileSync(
  path.join(ARTIFACTS_DIR, 'release-manifest.json'),
  `${JSON.stringify(releaseManifest, null, 2)}\n`,
);

const checksumLines = [
  `${zipSha256}  ${zipFilename}`,
  ...docChecksums.map((d) => `${d.sha256}  ${d.file}`),
];
fs.writeFileSync(path.join(ARTIFACTS_DIR, 'SHA256SUMS.txt'), `${checksumLines.join('\n')}\n`);

process.stdout.write(
  `[release:prepare] PASS version=${version} zip=${zipFilename} (${zipBytes} B) sha256=${zipSha256.slice(0, 12)}... storeAssets=${storeAssets.length} docs=${docChecksums.length} out=release-artifacts/\n`,
);
