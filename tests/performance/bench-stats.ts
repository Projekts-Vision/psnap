import os from 'node:os';

export interface BenchmarkSummary {
  name: string;
  samplesMs: number[];
  medianMs: number;
  p95Ms: number;
  minMs: number;
  maxMs: number;
  meanMs: number;
  budgetMs: number;
  passed: boolean;
}

export interface HostEnvironment {
  platform: string;
  osRelease: string;
  arch: string;
  cpuModel: string;
  cpuCores: number;
  totalMemoryGb: number;
  nodeVersion: string;
}

export function collectHostEnvironment(): HostEnvironment {
  const cpus = os.cpus();
  return {
    platform: os.platform(),
    osRelease: os.release(),
    arch: os.arch(),
    cpuModel: cpus[0]?.model.trim() ?? 'unknown',
    cpuCores: cpus.length,
    totalMemoryGb: Number((os.totalmem() / 1024 ** 3).toFixed(2)),
    nodeVersion: process.version,
  };
}

export function percentile(sortedValues: number[], p: number): number {
  if (sortedValues.length === 0) return 0;
  const clamped = Math.min(100, Math.max(0, p));
  const idx = Math.ceil((clamped / 100) * sortedValues.length) - 1;
  return sortedValues[Math.max(0, Math.min(sortedValues.length - 1, idx))];
}

export function summarizeSamples(
  name: string,
  samplesMs: number[],
  budgetMs: number,
): BenchmarkSummary {
  const sorted = [...samplesMs].sort((a, b) => a - b);
  const sum = sorted.reduce((acc, v) => acc + v, 0);
  const medianMs = percentile(sorted, 50);
  const p95Ms = percentile(sorted, 95);
  return {
    name,
    samplesMs: sorted,
    medianMs: Number(medianMs.toFixed(2)),
    p95Ms: Number(p95Ms.toFixed(2)),
    minMs: Number((sorted[0] ?? 0).toFixed(2)),
    maxMs: Number((sorted[sorted.length - 1] ?? 0).toFixed(2)),
    meanMs: Number((sorted.length > 0 ? sum / sorted.length : 0).toFixed(2)),
    budgetMs,
    passed: p95Ms <= budgetMs,
  };
}

export function formatBenchmarkTable(summaries: BenchmarkSummary[]): string {
  const header =
    '| Benchmark | Median (ms) | p95 (ms) | Min (ms) | Max (ms) | Budget (ms) | Status |';
  const divider = '|---|---:|---:|---:|---:|---:|---|';
  const rows = summaries.map((s) => {
    const status = s.passed ? 'PASS' : 'MISS';
    return `| ${s.name} | ${s.medianMs} | ${s.p95Ms} | ${s.minMs} | ${s.maxMs} | < ${s.budgetMs} | ${status} |`;
  });
  return [header, divider, ...rows].join('\n');
}
