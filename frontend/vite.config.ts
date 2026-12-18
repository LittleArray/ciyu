import { defineConfig, type Plugin } from 'vite';
import vue from '@vitejs/plugin-vue';
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const frontendDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(frontendDir, '..');
const wwwDir = path.resolve(repoRoot, 'www');
const desktopFrontendDir = path.resolve(repoRoot, 'desktop', 'frontend');

function readBuildVersion() {
  let pkgVersion = '0.0.0';
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8'));
    if (pkg && typeof pkg.version === 'string' && pkg.version.trim()) {
      pkgVersion = pkg.version.trim();
    }
  } catch {
    /* ignore */
  }
  const version = (process.env.CIYU_VERSION || pkgVersion).replace(/^v/i, '');

  let gitSha = '';
  try {
    gitSha = execSync('git rev-parse --short HEAD', { cwd: repoRoot, encoding: 'utf8' }).trim();
  } catch {
    /* ignore */
  }

  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const buildTime = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}`;

  return { version, gitSha, buildTime };
}

const STATIC_MIME: Record<string, string> = {
  '.wasm': 'application/wasm',
  '.db': 'application/octet-stream',
  '.js': 'text/javascript; charset=utf-8',
  '.ttf': 'font/ttf',
  '.svg': 'image/svg+xml',
  '.png': 'image/png'
};

/**
 * 开发态把 /assets/cet4.db、/core/*、/vendor/*、/fonts/* 直接映射到仓库 www/ 下，
 * 避免重复拷贝大文件，同时为 WASM 注入 COOP/COEP 响应头。
 */
function ciyuDevStaticPlugin(): Plugin {
  const prefixes = ['/assets/', '/core/', '/vendor/', '/fonts/'];
  return {
    name: 'ciyu-dev-static',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
        res.setHeader('Cross-Origin-Embedder-Policy', 'require-corp');
        const urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
        if (!prefixes.some((p) => urlPath.startsWith(p))) {
          next();
          return;
        }
        const target = path.resolve(wwwDir, '.' + urlPath);
        if (!target.startsWith(wwwDir) || !fs.existsSync(target) || fs.statSync(target).isDirectory()) {
          next();
          return;
        }
        const ext = path.extname(target).toLowerCase();
        res.setHeader('Content-Type', STATIC_MIME[ext] || 'application/octet-stream');
        res.setHeader('Cache-Control', 'no-store');
        fs.createReadStream(target).pipe(res);
      });
    }
  };
}

function copyIfExists(src: string, dest: string) {
  if (!fs.existsSync(src)) return;
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(src, dest);
}

/**
 * Desktop 构建后把必要的离线资源（字体、词库、过渡期 sql-wasm）同步到 desktop/frontend/，
 * 刻意不拷贝 4.7MB 的 core.wasm（Desktop 直接调用 Go 原生 CoreService）。
 */
function desktopAssetsPlugin(isDesktop: boolean): Plugin {
  return {
    name: 'ciyu-desktop-assets',
    buildStart() {
      if (!isDesktop) {
        const distDir = path.join(wwwDir, 'dist');
        if (fs.existsSync(distDir)) fs.rmSync(distDir, { recursive: true, force: true });
      }
    },
    closeBundle() {
      if (!isDesktop) return;
      copyIfExists(
        path.join(wwwDir, 'fonts', 'NotoSansMono-Regular.ttf'),
        path.join(desktopFrontendDir, 'fonts', 'NotoSansMono-Regular.ttf')
      );
      copyIfExists(
        path.join(wwwDir, 'assets', 'cet4.db'),
        path.join(desktopFrontendDir, 'assets', 'cet4.db')
      );
      copyIfExists(
        path.join(wwwDir, 'vendor', 'sql-wasm.js'),
        path.join(desktopFrontendDir, 'vendor', 'sql-wasm.js')
      );
      copyIfExists(
        path.join(wwwDir, 'vendor', 'sql-wasm.wasm'),
        path.join(desktopFrontendDir, 'vendor', 'sql-wasm.wasm')
      );
    }
  };
}

export default defineConfig(({ mode }) => {
  const isDesktop = mode === 'desktop';
  const target = isDesktop ? 'desktop' : mode === 'android' ? 'android' : 'web';
  const buildInfo = readBuildVersion();

  return {
    root: frontendDir,
    base: './',
    plugins: [vue(), ciyuDevStaticPlugin(), desktopAssetsPlugin(isDesktop)],
    resolve: {
      alias: {
        '@': path.resolve(frontendDir, 'src')
      }
    },
    define: {
      __CIYU_TARGET__: JSON.stringify(target),
      __CIYU_VERSION__: JSON.stringify(buildInfo.version),
      __CIYU_GIT_SHA__: JSON.stringify(buildInfo.gitSha),
      __CIYU_BUILD_TIME__: JSON.stringify(buildInfo.buildTime)
    },
    server: {
      host: '127.0.0.1',
      port: 8090
    },
    build: {
      outDir: isDesktop ? desktopFrontendDir : wwwDir,
      // Android 输出到 www/ 时保留 build:core / build:db 生成的二进制与 vendor 资产
      emptyOutDir: isDesktop,
      assetsDir: 'dist',
      sourcemap: false,
      target: 'es2020'
    }
  };
});
