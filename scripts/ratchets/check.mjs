import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const BASELINE_PATH = path.join(ROOT, 'scripts', 'ratchets', 'baseline.json');
const COVERAGE_SUMMARY = path.join(ROOT, 'coverage', 'coverage-summary.json');
const BUNDLE_REPORT = path.join(ROOT, '.output', 'bundle-report.json');
const requireAll = process.argv.includes('--require-all');

function walkTs(dir) {
  if (!fs.existsSync(dir)) return [];
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name === '.output' || entry.name === 'dist') {
        continue;
      }
      out.push(...walkTs(full));
    } else if (/\.(ts|tsx)$/.test(entry.name) && !entry.name.endsWith('.d.ts')) {
      out.push(full);
    }
  }
  return out;
}

function countDuplicateBlocks(files, windowLines = 12) {
  const seen = new Map();
  let duplicates = 0;
  for (const file of files) {
    const lines = fs
      .readFileSync(file, 'utf8')
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l.length > 0 && !l.startsWith('//') && !l.startsWith('*'));
    for (let i = 0; i <= lines.length - windowLines; i += 1) {
      const chunk = lines.slice(i, i + windowLines).join('\n');
      if (chunk.length < 180) continue;
      const hash = crypto.createHash('sha1').update(chunk).digest('hex');
      const count = seen.get(hash) ?? 0;
      if (count === 1) duplicates += 1;
      seen.set(hash, count + 1);
    }
  }
  return duplicates;
}

if (!fs.existsSync(BASELINE_PATH)) {
  process.stderr.write('[verify:ratchets] Missing scripts/ratchets/baseline.json\n');
  process.exit(1);
}

const baseline = JSON.parse(fs.readFileSync(BASELINE_PATH, 'utf8'));
const failures = [];
const warnings = [];

const sourceFiles = [...walkTs(path.join(ROOT, 'src')), ...walkTs(path.join(ROOT, 'entrypoints'))];
const longFiles = [];
for (const file of sourceFiles) {
  const lineCount = fs.readFileSync(file, 'utf8').split('\n').length;
  if (lineCount > baseline.files.maxLinesReview) {
    longFiles.push(`${path.relative(ROOT, file)} (${lineCount} lines)`);
  }
}

const dupBlocks = countDuplicateBlocks(sourceFiles);
if (dupBlocks > baseline.duplication.maxDuplicateBlocks) {
  failures.push(
    `Duplicate 12-line blocks increased: ${dupBlocks} > baseline ${baseline.duplication.maxDuplicateBlocks}`,
  );
}

let coverageStatus = 'skipped';
if (fs.existsSync(COVERAGE_SUMMARY)) {
  const cov = JSON.parse(fs.readFileSync(COVERAGE_SUMMARY, 'utf8')).total;
  coverageStatus = `lines=${cov.lines.pct}% branches=${cov.branches.pct}% funcs=${cov.functions.pct}%`;
  for (const key of ['lines', 'branches', 'functions', 'statements']) {
    const actual = cov[key]?.pct ?? 0;
    const min = baseline.coverage[key] ?? 0;
    if (actual < min) {
      failures.push(`Coverage ratchet failed for ${key}: ${actual}% < baseline ${min}%`);
    }
  }
} else if (requireAll) {
  failures.push('coverage/coverage-summary.json missing (run pnpm test:coverage first)');
} else {
  warnings.push('coverage/coverage-summary.json not found yet (skipped)');
}

let bundleStatus = 'skipped';
if (fs.existsSync(BUNDLE_REPORT)) {
  const bundle = JSON.parse(fs.readFileSync(BUNDLE_REPORT, 'utf8'));
  bundleStatus = `${(bundle.totalBytes / 1024).toFixed(1)} KiB`;
  if (bundle.totalBytes > baseline.bundle.maxTotalBytes) {
    failures.push(
      `Bundle ratchet failed: ${bundle.totalBytes} B > baseline ${baseline.bundle.maxTotalBytes} B`,
    );
  }
  if ((bundle.largestJs?.bytes ?? 0) > baseline.bundle.maxSingleJsBytes) {
    failures.push(
      `Largest JS chunk ratchet failed: ${bundle.largestJs.bytes} B > baseline ${baseline.bundle.maxSingleJsBytes} B`,
    );
  }
} else if (requireAll) {
  failures.push('.output/bundle-report.json missing (run pnpm verify:bundle first)');
} else {
  warnings.push('.output/bundle-report.json not found yet (skipped)');
}

if (sourceFiles.length > baseline.files.maxSourceFiles) {
  failures.push(
    `Source file count ${sourceFiles.length} exceeds baseline cap ${baseline.files.maxSourceFiles}`,
  );
}

process.stdout.write(
  `[verify:ratchets] files=${sourceFiles.length} dupBlocks=${dupBlocks}/${baseline.duplication.maxDuplicateBlocks} coverage=[${coverageStatus}] bundle=[${bundleStatus}] longFiles=${longFiles.length}\n`,
);
for (const w of warnings) process.stdout.write(`  [warn] ${w}\n`);
for (const lf of longFiles.slice(0, 10)) {
  process.stdout.write(`  [review] >${baseline.files.maxLinesReview} lines: ${lf}\n`);
}
if (failures.length > 0) {
  for (const f of failures) process.stderr.write(`  - ${f}\n`);
  process.exit(1);
}
