import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const coreDir = path.join(repoRoot, 'core');
const outDir = path.join(repoRoot, 'www', 'core');
const wasmOut = path.join(outDir, 'core.wasm');
const execOut = path.join(outDir, 'wasm_exec.js');
const goBin = process.env.GO_BIN || 'go';

fs.mkdirSync(outDir, { recursive: true });

execFileSync(
  goBin,
  ['build', '-trimpath', '-ldflags=-s -w', '-o', wasmOut, './wasm'],
  {
    cwd: coreDir,
    stdio: 'inherit',
    env: { ...process.env, GOOS: 'js', GOARCH: 'wasm' }
  }
);

const goRoot = execFileSync(goBin, ['env', 'GOROOT'], { encoding: 'utf8' }).trim();
const candidates = [
  path.join(goRoot, 'lib', 'wasm', 'wasm_exec.js'),
  path.join(goRoot, 'misc', 'wasm', 'wasm_exec.js')
];
const execSrc = candidates.find((p) => fs.existsSync(p));
if (!execSrc) {
  throw new Error(`找不到 wasm_exec.js（已检查：${candidates.join(', ')}）`);
}

fs.copyFileSync(execSrc, execOut);

for (const file of [wasmOut, execOut]) {
  const sizeKb = (fs.statSync(file).size / 1024).toFixed(1);
  console.log(`Built ${path.relative(repoRoot, file)} (${sizeKb} KB)`);
}
