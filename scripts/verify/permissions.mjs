import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const MANIFEST_PATH = path.join(ROOT, '.output', 'chrome-mv3', 'manifest.json');
const WXT_CONFIG_PATH = path.join(ROOT, 'wxt.config.ts');
const PERMISSIONS_DOC = path.join(ROOT, 'docs', 'permissions', 'permissions.md');

const EXPECTED_CORE_PERMISSIONS = [
  'activeTab',
  'scripting',
  'storage',
  'downloads',
  'offscreen',
  'clipboardWrite',
  'debugger',
];
const EXPECTED_OPTIONAL_PERMISSIONS = [];

function parseArrayFromConfig(source, key) {
  const re = new RegExp(`${key}\\s*:\\s*\\[([^\\]]*)\\]`);
  const match = re.exec(source);
  if (!match) return [];
  return [...match[1].matchAll(/['"]([^'"]+)['"]/g)].map((m) => m[1]);
}

function readManifestPermissions() {
  if (fs.existsSync(MANIFEST_PATH)) {
    const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
    return {
      source: '.output/chrome-mv3/manifest.json',
      permissions: manifest.permissions ?? [],
      optionalPermissions: manifest.optional_permissions ?? [],
      hostPermissions: manifest.host_permissions ?? [],
    };
  }
  const cfg = fs.readFileSync(WXT_CONFIG_PATH, 'utf8');
  return {
    source: 'wxt.config.ts (manifest not built yet)',
    permissions: parseArrayFromConfig(cfg, 'permissions'),
    optionalPermissions: parseArrayFromConfig(cfg, 'optional_permissions'),
    hostPermissions: parseArrayFromConfig(cfg, 'host_permissions'),
  };
}

function readDocAllowlist() {
  if (!fs.existsSync(PERMISSIONS_DOC)) {
    return null;
  }
  const doc = fs.readFileSync(PERMISSIONS_DOC, 'utf8');
  const jsonBlock = /## Machine-Readable Allowlist[\s\S]*?```json\s*([\s\S]*?)```/.exec(doc);
  if (jsonBlock) {
    const parsed = JSON.parse(jsonBlock[1]);
    return {
      required: new Set(parsed.required ?? []),
      optional: new Set(parsed.optional ?? []),
      hostPermissions: new Set(parsed.hostPermissions ?? []),
    };
  }
  return null;
}

const info = readManifestPermissions();
const docAllowlist = readDocAllowlist();
const errors = [];

const allowedCore = docAllowlist?.required ?? new Set(EXPECTED_CORE_PERMISSIONS);
const allowedOptional = docAllowlist?.optional ?? new Set(EXPECTED_OPTIONAL_PERMISSIONS);
const allowedHosts = docAllowlist?.hostPermissions ?? new Set();

for (const perm of info.permissions) {
  if (!allowedCore.has(perm)) {
    errors.push(`Unexpected required permission: "${perm}"`);
  }
}

for (const perm of info.optionalPermissions) {
  if (!allowedOptional.has(perm)) {
    errors.push(`Unexpected optional permission: "${perm}"`);
  }
}

for (const host of info.hostPermissions) {
  if (!allowedHosts.has(host)) {
    errors.push(`Unexpected blanket host permission: "${host}"`);
  }
}

if (!docAllowlist) {
  process.stdout.write(
    `[verify:permissions] WARNING: docs/permissions/permissions.md not found yet (checked against locked spec allowlist)\n`,
  );
}

process.stdout.write(
  `[verify:permissions] source=${info.source} permissions=[${info.permissions.join(', ')}] optional=[${info.optionalPermissions.join(', ')}] host=[${info.hostPermissions.join(', ')}]\n`,
);

if (errors.length > 0) {
  for (const e of errors) process.stderr.write(`  - ${e}\n`);
  process.exit(1);
}
