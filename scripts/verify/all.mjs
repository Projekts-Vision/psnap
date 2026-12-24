import { spawnSync } from 'node:child_process';

const steps = [
  { name: 'format:check', cmd: 'pnpm', args: ['run', 'format:check'] },
  { name: 'lint', cmd: 'pnpm', args: ['run', 'lint'] },
  { name: 'typecheck', cmd: 'pnpm', args: ['run', 'typecheck'] },
  { name: 'verify:architecture', cmd: 'node', args: ['scripts/verify/architecture.mjs'] },
  { name: 'test:coverage', cmd: 'pnpm', args: ['run', 'test:coverage'] },
  { name: 'build', cmd: 'pnpm', args: ['run', 'build'] },
  { name: 'verify:permissions', cmd: 'node', args: ['scripts/verify/permissions.mjs'] },
  { name: 'verify:bundle', cmd: 'node', args: ['scripts/verify/bundle.mjs'] },
  { name: 'verify:licenses', cmd: 'node', args: ['scripts/verify/licenses.mjs'] },
  {
    name: 'verify:ratchets',
    cmd: 'node',
    args: ['scripts/ratchets/check.mjs', '--require-all'],
  },
];

const results = [];
let failed = false;

for (const step of steps) {
  process.stdout.write(`\n=== ${step.name} ===\n`);
  const res = spawnSync(step.cmd, step.args, {
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
  const ok = res.status === 0;
  results.push({ name: step.name, ok, status: res.status ?? 1 });
  if (!ok) failed = true;
}

process.stdout.write('\n=== VERIFY SUMMARY ===\n');
for (const r of results) {
  process.stdout.write(`  ${r.ok ? 'PASS' : 'FAIL'}  ${r.name} (exit ${r.status})\n`);
}

if (failed) {
  process.exit(1);
}
