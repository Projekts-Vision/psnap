import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const SCAN_DIRS = ['src', 'entrypoints'];
const EXTS = new Set(['.ts', '.tsx', '.mts', '.cts']);

const DOMAIN_FORBIDDEN_PACKAGES = new Set([
  'react',
  'react-dom',
  'chrome',
  'dexie',
  'webextension-polyfill',
  'fake-indexeddb',
  'tailwindcss',
  'lucide-react',
  'wxt',
  'fflate',
]);

const DOMAIN_FORBIDDEN_LAYERS = [
  'src/ui/',
  'src/storage/',
  'src/platform/',
  'src/capture/',
  'src/editor/',
  'src/export/',
  'src/processing/',
  'src/features/',
  'entrypoints/',
];

const UI_FORBIDDEN_PACKAGES = new Set(['dexie']);
const CAPTURE_FORBIDDEN_PACKAGES = new Set(['react', 'react-dom', 'lucide-react']);

const DOMAIN_DOM_GLOBALS =
  /\b(window|document|navigator|localStorage|sessionStorage|indexedDB|HTMLElement|HTMLCanvasElement|CanvasRenderingContext2D|OffscreenCanvas)\b/;

function toPosix(p) {
  return p.split(path.sep).join('/');
}

function walkFiles(dir) {
  if (!fs.existsSync(dir)) return [];
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === '.output') {
        continue;
      }
      results.push(...walkFiles(full));
    } else if (EXTS.has(path.extname(entry.name)) && !entry.name.endsWith('.d.ts')) {
      results.push(full);
    }
  }
  return results;
}

function stripCommentsAndStrings(code) {
  return code
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
    .replace(/\/\/[^\n]*/g, (m) => ' '.repeat(m.length))
    .replace(/`(?:\\.|[^`\\])*`/g, (m) => m.replace(/[^\n]/g, ' '))
    .replace(/"(?:\\.|[^"\\])*"/g, '""')
    .replace(/'(?:\\.|[^'\\])*'/g, "''");
}

function stripComments(code) {
  return code
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
    .replace(/\/\/[^\n]*/g, (m) => ' '.repeat(m.length));
}

function extractImports(code) {
  const clean = stripComments(code);
  const specifiers = [];
  const patterns = [
    /(?:import|export)\s+(?:type\s+)?(?:[\s\S]*?\s+from\s+)?['"]([^'"]+)['"]/g,
    /import\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
  ];
  for (const pattern of patterns) {
    let match;
    while ((match = pattern.exec(clean)) !== null) {
      specifiers.push(match[1]);
    }
  }
  return specifiers;
}

function resolveLocal(fromFile, specifier, allFilesSet) {
  let base;
  if (specifier.startsWith('@/')) {
    base = path.join(ROOT, 'src', specifier.slice(2));
  } else if (specifier.startsWith('.')) {
    base = path.resolve(path.dirname(fromFile), specifier);
  } else {
    return null;
  }

  const candidates = [
    base,
    `${base}.ts`,
    `${base}.tsx`,
    `${base}.mts`,
    path.join(base, 'index.ts'),
    path.join(base, 'index.tsx'),
  ];
  for (const c of candidates) {
    if (allFilesSet.has(c)) return c;
  }
  return base;
}

function pkgRoot(specifier) {
  if (specifier.startsWith('@')) {
    const parts = specifier.split('/');
    return parts.length >= 2 ? `${parts[0]}/${parts[1]}` : specifier;
  }
  return specifier.split('/')[0];
}

function findCycles(graph) {
  const visited = new Set();
  const stack = new Set();
  const pathStack = [];
  const cycles = new Set();

  function dfs(node) {
    if (stack.has(node)) {
      const idx = pathStack.indexOf(node);
      if (idx !== -1) {
        const cycle = pathStack.slice(idx).map((f) => toPosix(path.relative(ROOT, f)));
        const min = [...cycle].sort()[0];
        const minIdx = cycle.indexOf(min);
        const rotated = [...cycle.slice(minIdx), ...cycle.slice(0, minIdx)];
        cycles.add([...rotated, rotated[0]].join(' -> '));
      }
      return;
    }
    if (visited.has(node)) return;
    visited.add(node);
    stack.add(node);
    pathStack.push(node);
    for (const next of graph.get(node) ?? []) {
      dfs(next);
    }
    pathStack.pop();
    stack.delete(node);
  }

  for (const node of graph.keys()) {
    if (!visited.has(node)) dfs(node);
  }
  return [...cycles];
}

const files = SCAN_DIRS.flatMap((d) => walkFiles(path.join(ROOT, d)));
const allFilesSet = new Set(files);
const violations = [];
const graph = new Map();

for (const file of files) {
  const rel = toPosix(path.relative(ROOT, file));
  const code = fs.readFileSync(file, 'utf8');
  const isTest = /\.test\.(ts|tsx)$/.test(rel);
  const imports = extractImports(code);
  const edges = [];

  const isDomain = rel.startsWith('src/domain/');
  const isUi =
    rel.startsWith('src/ui/') || /^entrypoints\/(popup|studio|library|options)\//.test(rel);
  const isCapture = rel.startsWith('src/capture/');

  for (const spec of imports) {
    const resolved = resolveLocal(file, spec, allFilesSet);
    const resolvedRel = resolved ? toPosix(path.relative(ROOT, resolved)) : null;
    if (resolved && allFilesSet.has(resolved)) {
      edges.push(resolved);
    }

    if (isDomain && !isTest) {
      if (!spec.startsWith('.') && !spec.startsWith('@/')) {
        const root = pkgRoot(spec);
        if (DOMAIN_FORBIDDEN_PACKAGES.has(root)) {
          violations.push(`${rel}: domain cannot import package "${spec}"`);
        }
      } else if (resolvedRel) {
        if (DOMAIN_FORBIDDEN_LAYERS.some((prefix) => resolvedRel.startsWith(prefix))) {
          violations.push(`${rel}: domain cannot import "${resolvedRel}"`);
        }
      }
    }

    if (isUi && !isTest) {
      if (!spec.startsWith('.') && !spec.startsWith('@/')) {
        if (UI_FORBIDDEN_PACKAGES.has(pkgRoot(spec))) {
          violations.push(`${rel}: UI cannot import "${spec}" directly`);
        }
      } else if (resolvedRel && resolvedRel.startsWith('src/storage/database/')) {
        violations.push(`${rel}: UI cannot import storage database internals "${resolvedRel}"`);
      }
    }

    if (isCapture && !isTest && !spec.startsWith('.') && !spec.startsWith('@/')) {
      if (CAPTURE_FORBIDDEN_PACKAGES.has(pkgRoot(spec))) {
        violations.push(`${rel}: capture engine cannot import "${spec}"`);
      }
    }
  }

  if (isDomain && !isTest) {
    const sanitized = stripCommentsAndStrings(code);
    const lines = sanitized.split('\n');
    for (let i = 0; i < lines.length; i += 1) {
      const m = DOMAIN_DOM_GLOBALS.exec(lines[i]);
      if (m) {
        violations.push(`${rel}:${i + 1}: domain must not reference DOM global "${m[1]}"`);
      }
    }
  }

  graph.set(file, edges);
}

const cycles = findCycles(graph);
for (const cycle of cycles) {
  violations.push(`Circular dependency: ${cycle}`);
}

// Verify every static sendMessage('<type>', ...) call has a registered route handler
// in entrypoints/background.ts or entrypoints/offscreen/main.ts.
const ROUTE_OWNER_FILES = [
  path.join(ROOT, 'entrypoints', 'background.ts'),
  path.join(ROOT, 'entrypoints', 'offscreen', 'main.ts'),
];
const registeredRoutes = new Set();
for (const ownerFile of ROUTE_OWNER_FILES) {
  if (!fs.existsSync(ownerFile)) continue;
  const clean = stripComments(fs.readFileSync(ownerFile, 'utf8'));
  const routeKeyRe = /\[\s*['"]([a-z][a-z0-9-]*:[a-z0-9-]+)['"]\s*,\s*\{/g;
  let match;
  while ((match = routeKeyRe.exec(clean)) !== null) {
    registeredRoutes.add(match[1]);
  }
}

const sendMessageCallRe =
  /\bsendMessage\s*(?:<[^>]*>)?\s*\(\s*(?:['"]([a-z][a-z0-9-]*:[a-z0-9-]+)['"]|\{[^}]*\btype\s*:\s*['"]([a-z][a-z0-9-]*:[a-z0-9-]+)['"])/g;
let messageCallsChecked = 0;
for (const file of files) {
  const rel = toPosix(path.relative(ROOT, file));
  if (/\.test\.(ts|tsx)$/.test(rel)) continue;
  const clean = stripComments(fs.readFileSync(file, 'utf8'));
  let match;
  while ((match = sendMessageCallRe.exec(clean)) !== null) {
    messageCallsChecked += 1;
    const msgType = match[1] ?? match[2];
    if (!registeredRoutes.has(msgType)) {
      violations.push(
        `${rel}: sendMessage('${msgType}') has no registered route in background.ts or offscreen/main.ts`,
      );
    }
  }
}

process.stdout.write(
  `[verify:architecture] scanned ${files.length} files, ${cycles.length} circular deps, ${messageCallsChecked} sendMessage calls (${registeredRoutes.size} routes), ${violations.length} violations\n`,
);

if (violations.length > 0) {
  for (const v of violations) {
    process.stderr.write(`  - ${v}\n`);
  }
  process.exit(1);
}
