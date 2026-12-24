import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const ALLOWED = new Set([
  'MIT',
  'ISC',
  'BSD-2-Clause',
  'BSD-3-Clause',
  'Apache-2.0',
  '0BSD',
  'CC0-1.0',
  'CC-BY-4.0',
  'CC-BY-3.0',
  'MPL-2.0',
  'Unlicense',
  'WTFPL',
  'Python-2.0',
  'BlueOak-1.0.0',
  'Zlib',
  'BSL-1.0',
  'Artistic-2.0',
  'PSF-2.0',
]);

const FORBIDDEN_PATTERN = /\b(GPL|AGPL|SSPL|LGPL|CPAL|EUPL)\b/i;

function normalizeLicense(raw) {
  if (!raw) return 'UNKNOWN';
  if (typeof raw === 'string') return raw.trim();
  if (typeof raw === 'object' && typeof raw.type === 'string') return raw.type.trim();
  return 'UNKNOWN';
}

function isAllowedExpression(expr) {
  if (!expr || expr === 'UNKNOWN') return false;
  if (ALLOWED.has(expr)) return true;

  // Handle simple SPDX OR / AND expressions (e.g. "(MIT OR GPL-3.0-or-later)").
  const cleaned = expr.replace(/[()]/g, ' ').trim();
  if (/\bOR\b/.test(cleaned)) {
    return cleaned.split(/\s+OR\s+/).some((part) => isAllowedExpression(part.trim()));
  }
  if (/\bAND\b/.test(cleaned)) {
    return cleaned.split(/\s+AND\s+/).every((part) => isAllowedExpression(part.trim()));
  }
  if (FORBIDDEN_PATTERN.test(expr)) return false;
  return false;
}

const pkgJson = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const directDeps = {
  ...(pkgJson.dependencies ?? {}),
  ...(pkgJson.devDependencies ?? {}),
};

function extractLicenseField(meta) {
  if (meta.license) return meta.license;
  if (Array.isArray(meta.licenses)) return meta.licenses[0];
  return meta.licenses;
}

const issues = [];
let checked = 0;

for (const name of Object.keys(directDeps).sort()) {
  const pkgFile = path.join(ROOT, 'node_modules', name, 'package.json');
  if (!fs.existsSync(pkgFile)) {
    issues.push(`Direct dependency "${name}" is not installed in node_modules`);
    continue;
  }
  const meta = JSON.parse(fs.readFileSync(pkgFile, 'utf8'));
  const lic = normalizeLicense(extractLicenseField(meta));
  checked += 1;
  if (!isAllowedExpression(lic)) {
    issues.push(`Direct dependency "${name}@${meta.version}" has unapproved license "${lic}"`);
  }
}

// Check transitive packages inside pnpm store if present.
const pnpmDir = path.join(ROOT, 'node_modules', '.pnpm');
let transitiveChecked = 0;
if (fs.existsSync(pnpmDir)) {
  const seen = new Set();
  for (const entry of fs.readdirSync(pnpmDir, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name === 'node_modules') continue;
    const nm = path.join(pnpmDir, entry.name, 'node_modules');
    if (!fs.existsSync(nm)) continue;
    for (const pkg of fs.readdirSync(nm, { withFileTypes: true })) {
      if (!pkg.isDirectory()) continue;
      const pkgPaths = pkg.name.startsWith('@')
        ? fs
            .readdirSync(path.join(nm, pkg.name), { withFileTypes: true })
            .filter((s) => s.isDirectory())
            .map((s) => path.join(nm, pkg.name, s.name, 'package.json'))
        : [path.join(nm, pkg.name, 'package.json')];

      for (const p of pkgPaths) {
        if (!fs.existsSync(p)) continue;
        const meta = JSON.parse(fs.readFileSync(p, 'utf8'));
        const id = `${meta.name}@${meta.version}`;
        if (!meta.name || seen.has(id)) continue;
        seen.add(id);
        transitiveChecked += 1;
        const lic = normalizeLicense(extractLicenseField(meta));
        if (
          !meta.private &&
          !isAllowedExpression(lic) &&
          (FORBIDDEN_PATTERN.test(lic) || lic === 'UNKNOWN')
        ) {
          issues.push(`Transitive dependency "${id}" has disallowed/unknown license "${lic}"`);
        }
      }
    }
  }
}

process.stdout.write(
  `[verify:licenses] direct=${checked} transitive=${transitiveChecked} issues=${issues.length}\n`,
);

if (issues.length > 0) {
  for (const issue of issues) process.stderr.write(`  - ${issue}\n`);
  process.exit(1);
}
