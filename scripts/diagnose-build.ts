import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { build, type Plugin } from 'vite';

interface MemorySnapshot {
  stage: string;
  tsMs: number;
  rssBytes: number;
  heapUsedBytes: number;
  heapTotalBytes: number;
  externalBytes: number;
  arrayBuffersBytes: number;
  vmHwmBytes: number | null;
}

interface DistAssetReport {
  file: string;
  relPath: string;
  sizeBytes: number;
  gzipBytes: number | null;
  kind: 'js' | 'css' | 'html' | 'other';
  chunkGroup: string;
  imports: string[];
}

interface ModuleSummary {
  id: string;
  shortId: string;
  pkg: string;
  chunkGroup: string;
  sourceBytes: number;
  renderedBytes: number;
}

interface CycleReport {
  scope: 'vendor-tfjs' | 'vendor-media' | 'cross-chunk' | 'app';
  size: number;
  samplePath: string[];
  packages: string[];
}

interface LogFinding {
  severity: 'error' | 'warn' | 'info';
  category: 'memory' | 'dependency' | 'circular' | 'rolldown' | 'config' | 'runtime';
  message: string;
  line?: string;
}

const ROOT_DIR = path.resolve(import.meta.dirname, '..');
const DIST_DIR = path.resolve(ROOT_DIR, 'dist');

function formatBytes(bytes: number | null | undefined): string {
  if (bytes == null || !Number.isFinite(bytes) || bytes < 0) return 'n/a';
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(2)} MB`;
  return `${(mb / 1024).toFixed(2)} GB`;
}

function readVmHwmBytes(): number | null {
  try {
    const status = fs.readFileSync('/proc/self/status', 'utf8');
    const match = status.match(/^VmHWM:\s+(\d+)\s+kB/m);
    if (match?.[1]) {
      return Number(match[1]) * 1024;
    }
  } catch {
    // Non-Linux environment
  }
  return null;
}

function readContainerMemoryLimitBytes(): { limitBytes: number | null; source: string } {
  const candidates: Array<{ file: string; label: string }> = [
    { file: '/sys/fs/cgroup/memory.max', label: 'cgroup v2 memory.max' },
    { file: '/sys/fs/cgroup/memory/memory.limit_in_bytes', label: 'cgroup v1 memory.limit_in_bytes' },
  ];
  for (const c of candidates) {
    try {
      const raw = fs.readFileSync(c.file, 'utf8').trim();
      if (!raw || raw === 'max') continue;
      const val = Number(raw);
      if (Number.isFinite(val) && val > 0 && val < 1e15) {
        return { limitBytes: val, source: c.label };
      }
    } catch {
      // Ignore missing cgroup file
    }
  }
  return { limitBytes: os.totalmem(), source: 'os.totalmem()' };
}

function takeMemorySnapshot(stage: string, startMs: number): MemorySnapshot {
  const mem = process.memoryUsage();
  return {
    stage,
    tsMs: Math.round(performance.now() - startMs),
    rssBytes: mem.rss,
    heapUsedBytes: mem.heapUsed,
    heapTotalBytes: mem.heapTotal,
    externalBytes: mem.external,
    arrayBuffersBytes: mem.arrayBuffers,
    vmHwmBytes: readVmHwmBytes(),
  };
}

function extractPackageName(moduleId: string): string {
  const clean = moduleId.split('?')[0].replace(/\\/g, '/');
  const nmIdx = clean.lastIndexOf('/node_modules/');
  if (nmIdx === -1) {
    if (clean.startsWith('\0')) return `virtual:${clean.slice(1, 32)}`;
    return clean.startsWith(ROOT_DIR.replace(/\\/g, '/'))
      ? path.relative(ROOT_DIR, clean).split('/')[0] || 'src'
      : 'local';
  }
  const rest = clean.slice(nmIdx + '/node_modules/'.length);
  const parts = rest.split('/');
  if (parts[0]?.startsWith('@') && parts[1]) {
    return `${parts[0]}/${parts[1]}`;
  }
  return parts[0] || 'unknown';
}

function classifyChunkGroup(moduleId: string): string {
  const norm = moduleId.replace(/\\/g, '/');
  if (/\/node_modules\/@tensorflow\//.test(norm)) return 'vendor-tfjs';
  if (/\/node_modules\/(react|react-dom|scheduler)\//.test(norm)) return 'vendor-react';
  if (/\/node_modules\/(lucide-react|motion|framer-motion)\//.test(norm)) return 'vendor-ui';
  if (/\/node_modules\/(jszip|mp4-muxer|webm-muxer)\//.test(norm)) return 'vendor-media';
  if (norm.includes('/node_modules/')) return 'vendor-other';
  if (norm.includes('/src/workers/')) return 'worker';
  return 'app';
}

function shortenModuleId(id: string): string {
  const clean = id.split('?')[0].replace(/\\/g, '/');
  const rootNorm = ROOT_DIR.replace(/\\/g, '/') + '/';
  let out = clean.startsWith(rootNorm) ? clean.slice(rootNorm.length) : clean;
  const nmIdx = out.lastIndexOf('node_modules/');
  if (nmIdx !== -1) {
    out = out.slice(nmIdx + 'node_modules/'.length);
  }
  return out;
}

function classifyDistChunkGroup(fileName: string): string {
  if (fileName.startsWith('vendor-tfjs') || fileName.startsWith('tfjs-')) return 'vendor-tfjs';
  if (
    fileName.startsWith('vendor-media') ||
    fileName.startsWith('vendor-jszip') ||
    fileName.startsWith('vendor-muxers')
  ) {
    return 'vendor-media';
  }
  if (fileName.startsWith('vendor-react')) return 'vendor-react';
  if (
    fileName.startsWith('vendor-ui') ||
    fileName.startsWith('vendor-icons') ||
    fileName.startsWith('vendor-motion')
  ) {
    return 'vendor-ui';
  }
  if (fileName.includes('Worker') || fileName.includes('worker')) return 'worker';
  if (
    fileName.startsWith('DjStudioModal') ||
    fileName.startsWith('MixStudioModal') ||
    fileName.startsWith('ExportModal')
  ) {
    return 'studio-lazy';
  }
  if (fileName.startsWith('index')) return 'entry';
  return 'chunk';
}

function parseJsChunkImports(code: string): string[] {
  const deps = new Set<string>();
  const importRe = /(?:import|export)\s+(?:[^'"]*?\s+from\s+)?['"](\.\/[^'"]+\.js)['"]/g;
  const dynRe = /import\(\s*['"](\.\/[^'"]+\.js)['"]\s*\)/g;
  let m: RegExpExecArray | null;
  while ((m = importRe.exec(code)) !== null) {
    deps.add(m[1].replace(/^\.\//, ''));
  }
  while ((m = dynRe.exec(code)) !== null) {
    deps.add(m[1].replace(/^\.\//, ''));
  }
  return Array.from(deps);
}

function findGraphCycles(adj: Map<string, string[]>): string[][] {
  let index = 0;
  const indices = new Map<string, number>();
  const lowlink = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const sccs: string[][] = [];

  // Iterative Tarjan to avoid call-stack overflow on deep graphs (1000+ tfjs modules)
  function strongConnect(startNode: string): void {
    interface Frame {
      node: string;
      neighbors: string[];
      edgeIdx: number;
    }
    const callStack: Frame[] = [];

    const pushNode = (node: string) => {
      indices.set(node, index);
      lowlink.set(node, index);
      index++;
      stack.push(node);
      onStack.add(node);
      callStack.push({
        node,
        neighbors: adj.get(node) ?? [],
        edgeIdx: 0,
      });
    };

    pushNode(startNode);

    while (callStack.length > 0) {
      const top = callStack[callStack.length - 1];
      if (top.edgeIdx < top.neighbors.length) {
        const next = top.neighbors[top.edgeIdx++];
        if (!indices.has(next)) {
          pushNode(next);
        } else if (onStack.has(next)) {
          lowlink.set(top.node, Math.min(lowlink.get(top.node)!, indices.get(next)!));
        }
      } else {
        callStack.pop();
        if (callStack.length > 0) {
          const parent = callStack[callStack.length - 1];
          lowlink.set(parent.node, Math.min(lowlink.get(parent.node)!, lowlink.get(top.node)!));
        }
        if (lowlink.get(top.node) === indices.get(top.node)) {
          const component: string[] = [];
          while (true) {
            const w = stack.pop()!;
            onStack.delete(w);
            component.push(w);
            if (w === top.node) break;
          }
          if (component.length > 1) {
            sccs.push(component);
          } else {
            const self = component[0];
            if ((adj.get(self) ?? []).includes(self)) {
              sccs.push([self]);
            }
          }
        }
      }
    }
  }

  for (const node of adj.keys()) {
    if (!indices.has(node)) {
      strongConnect(node);
    }
  }
  return sccs;
}

function extractSampleCyclePath(scc: string[], adj: Map<string, string[]>): string[] {
  const sccSet = new Set(scc);
  const start = scc[0];
  const queue: string[][] = [[start]];
  const visited = new Set<string>();

  while (queue.length > 0) {
    const curPath = queue.shift()!;
    const tail = curPath[curPath.length - 1];
    const neighbors = (adj.get(tail) ?? []).filter((n) => sccSet.has(n));
    for (const next of neighbors) {
      if (next === start && curPath.length >= 2) {
        return [...curPath, start];
      }
      if (!visited.has(next) && curPath.length < 10) {
        visited.add(next);
        queue.push([...curPath, next]);
      }
    }
  }
  return scc.slice(0, 6);
}

function analyzeDistDirectory(): {
  exists: boolean;
  totalBytes: number;
  assets: DistAssetReport[];
  chunkCycles: string[][];
  issues: LogFinding[];
} {
  const issues: LogFinding[] = [];
  if (!fs.existsSync(DIST_DIR)) {
    issues.push({
      severity: 'warn',
      category: 'config',
      message: 'dist/ directory does not exist yet (production build has not written artifacts).',
    });
    return { exists: false, totalBytes: 0, assets: [], chunkCycles: [], issues };
  }

  const assets: DistAssetReport[] = [];
  let totalBytes = 0;

  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.isFile()) {
        const stat = fs.statSync(full);
        totalBytes += stat.size;
        const relPath = path.relative(DIST_DIR, full).replace(/\\/g, '/');
        const ext = path.extname(entry.name).toLowerCase();
        const kind: DistAssetReport['kind'] =
          ext === '.js' || ext === '.mjs'
            ? 'js'
            : ext === '.css'
              ? 'css'
              : ext === '.html'
                ? 'html'
                : 'other';

        let gzipBytes: number | null = null;
        let imports: string[] = [];
        if (kind === 'js' || kind === 'css' || kind === 'html') {
          const buf = fs.readFileSync(full);
          gzipBytes = zlib.gzipSync(buf, { level: 6 }).byteLength;
          if (kind === 'js') {
            imports = parseJsChunkImports(buf.toString('utf8'));
          }
        }

        assets.push({
          file: entry.name,
          relPath,
          sizeBytes: stat.size,
          gzipBytes,
          kind,
          chunkGroup: classifyDistChunkGroup(entry.name),
          imports,
        });
      }
    }
  };

  walk(DIST_DIR);
  assets.sort((a, b) => b.sizeBytes - a.sizeBytes);

  if (!assets.some((a) => a.relPath === 'index.html')) {
    issues.push({
      severity: 'error',
      category: 'config',
      message: 'dist/index.html is missing — Express static fallback will fail in production.',
    });
  }

  const chunkAdj = new Map<string, string[]>();
  for (const a of assets) {
    if (a.kind === 'js' && a.relPath.startsWith('assets/')) {
      chunkAdj.set(a.file, a.imports);
    }
  }
  const chunkCycles = findGraphCycles(chunkAdj);
  for (const cyc of chunkCycles) {
    issues.push({
      severity: 'error',
      category: 'circular',
      message: `Circular emitted chunk import cycle detected in dist/assets/: ${cyc.join(' -> ')}`,
    });
  }

  for (const a of assets) {
    if (a.kind === 'js' && a.sizeBytes > 1_500_000) {
      issues.push({
        severity: 'warn',
        category: 'memory',
        message: `Large JS bundle ${a.relPath} (${formatBytes(a.sizeBytes)}) may stress bundler memory limits.`,
      });
    }
  }

  const workerAsset = assets.find((a) => a.chunkGroup === 'worker');
  const vendorMediaAsset = assets.find((a) => a.chunkGroup === 'vendor-media');
  if (workerAsset && vendorMediaAsset && workerAsset.sizeBytes > 250_000) {
    issues.push({
      severity: 'info',
      category: 'rolldown',
      message: `Worker bundle ${workerAsset.relPath} (${formatBytes(workerAsset.sizeBytes)}) bundles its own muxer/worker dependencies inline (expected for Web Workers).`,
    });
  }

  return { exists: true, totalBytes, assets, chunkCycles, issues };
}

function analyzeBuildLogText(logText: string): LogFinding[] {
  const findings: LogFinding[] = [];
  const seen = new Set<string>();
  const add = (f: LogFinding) => {
    const key = `${f.severity}:${f.category}:${f.message}`;
    if (!seen.has(key)) {
      seen.add(key);
      findings.push(f);
    }
  };

  const lines = logText.split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    if (/heap out of memory|Allocation failed|Reached heap limit|ENOMEM|exit code 137|Killed/i.test(line)) {
      add({
        severity: 'error',
        category: 'memory',
        message: 'Node.js / bundler process ran out of memory (OOM / heap limit reached).',
        line,
      });
    } else if (/ERESOLVE|peerOptional|Conflicting peer dependency/i.test(line)) {
      add({
        severity: 'error',
        category: 'dependency',
        message: 'npm dependency resolution conflict (ERESOLVE) detected in logs.',
        line,
      });
    } else if (/CIRCULAR_DEPENDENCY|Circular dependency|CYCLIC_CROSS_CHUNK_REEXPORT/i.test(line)) {
      add({
        severity: 'warn',
        category: 'circular',
        message: 'Bundler reported circular dependency or cyclic cross-chunk re-export.',
        line,
      });
    } else if (/rolldown|codeSplitting|manualChunks|INVALID_OPTION/i.test(line) && /error|warn|unsupported|deprecated|failed/i.test(line)) {
      add({
        severity: 'warn',
        category: 'rolldown',
        message: 'Rolldown bundling configuration warning or error in build log.',
        line,
      });
    } else if (/configLoader:\s*'native'|__dirname.*unsupported/i.test(line)) {
      add({
        severity: 'warn',
        category: 'config',
        message: 'Vite native ESM config loader warning (e.g. __dirname usage in vite.config.ts).',
        line,
      });
    } else if (/SyntaxError:.*does not provide an export named/i.test(line)) {
      add({
        severity: 'error',
        category: 'runtime',
        message: 'Node.js TypeScript type-stripping runtime error (non-type import of TS type/interface).',
        line,
      });
    } else if (/Chunks are larger than|Some chunks are larger than/i.test(line)) {
      add({
        severity: 'warn',
        category: 'memory',
        message: 'Chunk size warning emitted during production bundling.',
        line,
      });
    }
  }

  return findings;
}

function findExistingLogFiles(): string[] {
  const found: string[] = [];
  const candidates = [
    path.join(ROOT_DIR, 'build.log'),
    path.join(ROOT_DIR, 'deploy.log'),
    path.join(ROOT_DIR, 'npm-debug.log'),
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) found.push(p);
  }
  const npmLogDir = path.join(os.homedir(), '.npm', '_logs');
  if (fs.existsSync(npmLogDir)) {
    try {
      const files = fs
        .readdirSync(npmLogDir)
        .filter((f) => f.endsWith('.log') || f.endsWith('.txt'))
        .map((f) => path.join(npmLogDir, f))
        .sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)
        .slice(0, 3);
      found.push(...files);
    } catch {
      // Ignore permission issues
    }
  }
  return found;
}

async function runInstrumentedDiagnosticBuild(): Promise<{
  success: boolean;
  errorMessage: string | null;
  durationMs: number;
  snapshots: MemorySnapshot[];
  peakRssBytes: number;
  peakHeapUsedBytes: number;
  warnings: Array<{ code: string; message: string; plugin?: string }>;
  moduleCount: number;
  groupStats: Record<string, { modules: number; sourceBytes: number; renderedBytes: number }>;
  packageStats: Array<{ pkg: string; group: string; modules: number; sourceBytes: number; renderedBytes: number }>;
  cycles: CycleReport[];
  leakedModules: Array<{ shortId: string; expectedGroup: string; actualChunk: string; renderedBytes: number }>;
}> {
  const startMs = performance.now();
  const snapshots: MemorySnapshot[] = [takeMemorySnapshot('before-build', startMs)];
  const warnings: Array<{ code: string; message: string; plugin?: string }> = [];
  const moduleAdjacency = new Map<string, string[]>();
  const moduleMeta = new Map<
    string,
    { shortId: string; pkg: string; group: string; sourceBytes: number; renderedBytes: number }
  >();
  const actualChunkByModuleId = new Map<string, { chunkName: string; renderedBytes: number }>();

  const sampler = setInterval(() => {
    snapshots.push(takeMemorySnapshot('during-build', startMs));
  }, 100);

  const diagnosticPlugin: Plugin = {
    name: 'pulsewave-build-diagnostics',
    buildStart() {
      snapshots.push(takeMemorySnapshot('buildStart', startMs));
    },
    buildEnd(err) {
      snapshots.push(takeMemorySnapshot(err ? 'buildEnd-error' : 'buildEnd', startMs));
      for (const id of this.getModuleIds()) {
        const info = this.getModuleInfo(id);
        if (!info) continue;
        const shortId = shortenModuleId(id);
        const pkg = extractPackageName(id);
        const group = classifyChunkGroup(id);
        const sourceBytes = typeof info.code === 'string' ? Buffer.byteLength(info.code, 'utf8') : 0;
        moduleMeta.set(id, {
          shortId,
          pkg,
          group,
          sourceBytes,
          renderedBytes: 0,
        });
        moduleAdjacency.set(id, [...(info.importedIds ?? [])]);
      }
    },
    renderStart() {
      snapshots.push(takeMemorySnapshot('renderStart', startMs));
    },
    generateBundle(_outputOptions, bundle) {
      snapshots.push(takeMemorySnapshot('generateBundle', startMs));
      for (const [fileName, item] of Object.entries(bundle)) {
        if (item.type !== 'chunk') continue;
        for (const [modId, modInfo] of Object.entries(item.modules)) {
          const prev = actualChunkByModuleId.get(modId);
          const renderedLen = modInfo.renderedLength ?? 0;
          if (!prev || renderedLen > prev.renderedBytes) {
            actualChunkByModuleId.set(modId, {
              chunkName: fileName,
              renderedBytes: renderedLen,
            });
          }
          const meta = moduleMeta.get(modId);
          if (meta) {
            meta.renderedBytes += renderedLen;
          }
        }
      }
    },
  };

  let success = true;
  let errorMessage: string | null = null;

  try {
    await build({
      root: ROOT_DIR,
      logLevel: 'silent',
      plugins: [diagnosticPlugin],
      build: {
        write: false,
        rolldownOptions: {
          onwarn(warning, defaultHandler) {
            warnings.push({
              code: warning.code || 'UNKNOWN',
              message: warning.message,
              plugin: warning.plugin,
            });
            void defaultHandler;
          },
        },
      },
    });
  } catch (err) {
    success = false;
    errorMessage = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
  } finally {
    clearInterval(sampler);
    snapshots.push(takeMemorySnapshot('after-build', startMs));
  }

  // Also scan direct node_modules import edges for vendor-tfjs and vendor-media if buildEnd aborted early
  const groupStats: Record<string, { modules: number; sourceBytes: number; renderedBytes: number }> = {};
  const pkgAgg = new Map<string, { pkg: string; group: string; modules: number; sourceBytes: number; renderedBytes: number }>();
  const leakedModules: Array<{ shortId: string; expectedGroup: string; actualChunk: string; renderedBytes: number }> = [];

  for (const [id, meta] of moduleMeta.entries()) {
    if (!groupStats[meta.group]) {
      groupStats[meta.group] = { modules: 0, sourceBytes: 0, renderedBytes: 0 };
    }
    groupStats[meta.group].modules++;
    groupStats[meta.group].sourceBytes += meta.sourceBytes;
    groupStats[meta.group].renderedBytes += meta.renderedBytes;

    const pkgKey = `${meta.group}::${meta.pkg}`;
    const existing = pkgAgg.get(pkgKey) ?? {
      pkg: meta.pkg,
      group: meta.group,
      modules: 0,
      sourceBytes: 0,
      renderedBytes: 0,
    };
    existing.modules++;
    existing.sourceBytes += meta.sourceBytes;
    existing.renderedBytes += meta.renderedBytes;
    pkgAgg.set(pkgKey, existing);

    if (meta.group === 'vendor-tfjs' || meta.group === 'vendor-media') {
      const actual = actualChunkByModuleId.get(id);
      const distGroup = actual ? classifyDistChunkGroup(path.basename(actual.chunkName)) : null;
      if (actual && distGroup !== meta.group && distGroup !== 'worker') {
        leakedModules.push({
          shortId: meta.shortId,
          expectedGroup: meta.group,
          actualChunk: actual.chunkName,
          renderedBytes: actual.renderedBytes,
        });
      }
    }
  }

  // Detect circular dependencies in the full module graph
  const rawSccs = findGraphCycles(moduleAdjacency);
  const cycles: CycleReport[] = rawSccs.map((scc) => {
    const sampleIds = extractSampleCyclePath(scc, moduleAdjacency);
    const groups = new Set(scc.map((id) => moduleMeta.get(id)?.group ?? classifyChunkGroup(id)));
    const pkgs = Array.from(new Set(scc.map((id) => moduleMeta.get(id)?.pkg ?? extractPackageName(id))));
    let scope: CycleReport['scope'] = 'app';
    if (groups.has('vendor-tfjs') && groups.size === 1) scope = 'vendor-tfjs';
    else if (groups.has('vendor-media') && groups.size === 1) scope = 'vendor-media';
    else if (groups.size > 1 && (groups.has('vendor-tfjs') || groups.has('vendor-media'))) scope = 'cross-chunk';

    return {
      scope,
      size: scc.length,
      samplePath: sampleIds.map(shortenModuleId),
      packages: pkgs,
    };
  });

  const peakRssBytes = Math.max(...snapshots.map((s) => s.vmHwmBytes ?? s.rssBytes));
  const peakHeapUsedBytes = Math.max(...snapshots.map((s) => s.heapUsedBytes));

  return {
    success,
    errorMessage,
    durationMs: Math.round(performance.now() - startMs),
    snapshots,
    peakRssBytes,
    peakHeapUsedBytes,
    warnings,
    moduleCount: moduleMeta.size,
    groupStats,
    packageStats: Array.from(pkgAgg.values()).sort((a, b) => b.renderedBytes - a.renderedBytes || b.sourceBytes - a.sourceBytes),
    cycles,
    leakedModules,
  };
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const jsonMode = args.includes('--json');
  const skipBuild = args.includes('--skip-build');
  const logIdx = args.indexOf('--log');
  const explicitLogPath = logIdx !== -1 ? args[logIdx + 1] : undefined;

  const containerMem = readContainerMemoryLimitBytes();
  const distReport = analyzeDistDirectory();

  const logSources = explicitLogPath ? [path.resolve(ROOT_DIR, explicitLogPath)] : findExistingLogFiles();
  const logFindings: Array<{ file: string; findings: LogFinding[] }> = [];
  for (const logFile of logSources) {
    if (fs.existsSync(logFile)) {
      const content = fs.readFileSync(logFile, 'utf8');
      const findings = analyzeBuildLogText(content);
      if (findings.length > 0) {
        logFindings.push({ file: logFile, findings });
      }
    }
  }

  const buildDiag = skipBuild ? null : await runInstrumentedDiagnosticBuild();

  if (jsonMode) {
    console.log(
      JSON.stringify(
        {
          containerMemory: containerMem,
          distReport,
          logFindings,
          buildDiag,
        },
        null,
        2
      )
    );
    return;
  }

  console.log('========================================================================');
  console.log(' PulseWave Studio · Production Bundle & Rolldown Diagnostics');
  console.log('========================================================================');
  console.log(`Container Memory Limit : ${formatBytes(containerMem.limitBytes)} (${containerMem.source})`);
  console.log(`Node.js Version        : ${process.version}`);
  console.log(`Workspace              : ${ROOT_DIR}`);
  console.log('');

  // 1. dist/ Analysis
  console.log('[1/4] dist/ Directory & Emitted Chunk Graph');
  if (!distReport.exists) {
    console.log('  - dist/ directory not found.');
  } else {
    console.log(`  - Total dist/ size: ${formatBytes(distReport.totalBytes)} across ${distReport.assets.length} files`);
    console.log('  - Top emitted assets:');
    for (const a of distReport.assets.slice(0, 12)) {
      const gz = a.gzipBytes != null ? ` (gzip ${formatBytes(a.gzipBytes)})` : '';
      const imps = a.imports.length > 0 ? ` -> imports [${a.imports.join(', ')}]` : '';
      console.log(`    * ${a.relPath.padEnd(42)} ${formatBytes(a.sizeBytes).padStart(10)}${gz}${imps}`);
    }
    console.log(
      `  - Cross-chunk import cycles in dist/assets/: ${distReport.chunkCycles.length === 0 ? 'None' : distReport.chunkCycles.map((c) => c.join(' -> ')).join('; ')}`
    );
    for (const issue of distReport.issues) {
      console.log(`  ! [${issue.severity.toUpperCase()}] ${issue.message}`);
    }
  }
  console.log('');

  // 2. Log Analysis
  console.log('[2/4] Deployment / npm / Build Log Analysis');
  if (logSources.length === 0) {
    console.log('  - No standalone build/npm log files found (pass --log <file> to inspect a Cloud Build log).');
  } else if (logFindings.length === 0) {
    console.log(`  - Scanned ${logSources.length} log file(s); no build/OOM/dependency errors found.`);
  } else {
    for (const entry of logFindings) {
      console.log(`  - Log: ${entry.file}`);
      for (const f of entry.findings) {
        console.log(`    ! [${f.severity.toUpperCase()}/${f.category}] ${f.message}`);
        if (f.line) console.log(`      > ${f.line.slice(0, 160)}`);
      }
    }
  }
  console.log('');

  // 3. Instrumented Rolldown Build & Memory Profile
  if (buildDiag) {
    console.log('[3/4] Instrumented Vite/Rolldown Build & Memory Profile');
    console.log(`  - Build status         : ${buildDiag.success ? 'SUCCEEDED' : 'FAILED'} in ${buildDiag.durationMs} ms`);
    if (buildDiag.errorMessage) {
      console.log(`  ! Build error          : ${buildDiag.errorMessage}`);
    }
    const memPct =
      containerMem.limitBytes && containerMem.limitBytes > 0
        ? ` (${((buildDiag.peakRssBytes / containerMem.limitBytes) * 100).toFixed(1)}% of limit)`
        : '';
    console.log(`  - Peak RSS / VmHWM     : ${formatBytes(buildDiag.peakRssBytes)}${memPct}`);
    console.log(`  - Peak V8 Heap Used    : ${formatBytes(buildDiag.peakHeapUsedBytes)}`);
    console.log(`  - Transformed modules  : ${buildDiag.moduleCount}`);
    console.log(`  - Rolldown warnings    : ${buildDiag.warnings.length}`);
    for (const w of buildDiag.warnings.slice(0, 10)) {
      console.log(`    ! [${w.code}] ${w.message.slice(0, 180)}`);
    }

    console.log('  - Memory timeline by build phase:');
    const seenStages = new Set<string>();
    for (const s of buildDiag.snapshots) {
      if (s.stage === 'during-build' && seenStages.has('during-build')) continue;
      if (s.stage !== 'during-build') seenStages.add(s.stage);
      if (s.stage === 'during-build' && s.rssBytes < buildDiag.peakRssBytes * 0.9) continue;
      if (s.stage === 'during-build') seenStages.add('during-build');
      console.log(
        `    * ${s.stage.padEnd(16)} +${String(s.tsMs).padStart(5)}ms | RSS ${formatBytes(s.rssBytes).padStart(9)} | Heap ${formatBytes(s.heapUsedBytes).padStart(9)} | Ext ${formatBytes(s.externalBytes).padStart(9)}`
      );
    }

    console.log('  - Chunk group module & byte breakdown:');
    for (const [grp, st] of Object.entries(buildDiag.groupStats).sort((a, b) => b[1].sourceBytes - a[1].sourceBytes)) {
      console.log(
        `    * ${grp.padEnd(14)} ${String(st.modules).padStart(5)} modules | Source ${formatBytes(st.sourceBytes).padStart(9)} | Bundled ${formatBytes(st.renderedBytes).padStart(9)}`
      );
    }

    console.log('  - Top packages in vendor-tfjs & vendor-media:');
    const focusPkgs = buildDiag.packageStats.filter(
      (p) => p.group === 'vendor-tfjs' || p.group === 'vendor-media'
    );
    for (const p of focusPkgs) {
      console.log(
        `    * [${p.group}] ${p.pkg.padEnd(32)} ${String(p.modules).padStart(5)} modules | Source ${formatBytes(p.sourceBytes).padStart(9)} | Bundled ${formatBytes(p.renderedBytes).padStart(9)}`
      );
    }

    if (buildDiag.leakedModules.length > 0) {
      console.log(`  ! Chunk routing leaks (${buildDiag.leakedModules.length} modules outside expected chunk):`);
      for (const l of buildDiag.leakedModules.slice(0, 10)) {
        console.log(
          `    * ${l.shortId} -> landed in ${l.actualChunk} instead of ${l.expectedGroup} (${formatBytes(l.renderedBytes)})`
        );
      }
    }
    console.log('');

    // 4. Circular Dependencies
    console.log('[4/4] Module Circular Dependency Analysis (Tarjan SCC)');
    const tfjsCycles = buildDiag.cycles.filter((c) => c.scope === 'vendor-tfjs');
    const mediaCycles = buildDiag.cycles.filter((c) => c.scope === 'vendor-media');
    const crossCycles = buildDiag.cycles.filter((c) => c.scope === 'cross-chunk');
    const appCycles = buildDiag.cycles.filter((c) => c.scope === 'app');

    console.log(
      `  - Total SCC cycles: ${buildDiag.cycles.length} (vendor-tfjs: ${tfjsCycles.length}, vendor-media: ${mediaCycles.length}, cross-chunk: ${crossCycles.length}, app/other: ${appCycles.length})`
    );
    for (const cyc of [...crossCycles, ...mediaCycles, ...tfjsCycles, ...appCycles].slice(0, 12)) {
      console.log(
        `    * [${cyc.scope}] (${cyc.size} modules, pkgs: ${cyc.packages.join(', ')}) ${cyc.samplePath.join(' -> ')}`
      );
    }
    console.log('');

    // Summary Diagnosis
    console.log('========================================================================');
    console.log(' Diagnostic Verdict');
    console.log('========================================================================');
    if (!buildDiag.success) {
      console.log(`FAIL: Production build threw: ${buildDiag.errorMessage}`);
      process.exitCode = 1;
    } else if (crossCycles.length > 0 || distReport.chunkCycles.length > 0) {
      console.log('WARN: Cross-chunk circular imports detected; review codeSplitting groups.');
    } else {
      console.log(
        `OK: Production bundling succeeded in ${buildDiag.durationMs}ms with peak RSS ${formatBytes(buildDiag.peakRssBytes)} ` +
          `and ${distReport.chunkCycles.length} cross-chunk cycles.`
      );
      if (tfjsCycles.length > 0 || mediaCycles.length > 0) {
        console.log(
          `NOTE: Found ${tfjsCycles.length} internal cycle(s) inside vendor-tfjs and ${mediaCycles.length} inside vendor-media. ` +
            'Because each vendor group is isolated in its own codeSplitting chunk, those cycles stay internal and do not break cross-chunk initialization.'
        );
      }
    }
  }
}

void main().catch((err) => {
  console.error('Diagnostic script crashed:', err);
  process.exit(1);
});
