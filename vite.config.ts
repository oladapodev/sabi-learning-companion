import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
const version: string = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;
function buildId() {
  const sha = process.env.VERCEL_GIT_COMMIT_SHA;
  if (sha && /^[0-9a-f]{7,40}$/i.test(sha)) return sha.slice(0, 7);
  try { const s = execFileSync('git', ['rev-parse', '--short=7', 'HEAD'], { cwd: root, timeout: 3000, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim(); return /^[0-9a-f]{7,40}$/.test(s) ? s : 'dev'; } catch { return 'dev'; }
}

// Source maps are made for error reports (docs/reference/TELEMETRY.md) but never published: the build writes them
// "hidden" (no sourceMappingURL comment) and this step moves every .map out of dist/ into maps/ (git-ignored),
// where only the server reads them. maps/ holds the maps of the last build only.
const keepMapsPrivate = () => ({
  name: 'sabi-private-source-maps',
  apply: 'build' as const,
  writeBundle(options: { dir?: string }) {
    const out = path.resolve(options.dir || path.join(root, 'dist'));
    const maps = path.join(root, 'maps');
    fs.mkdirSync(maps, { recursive: true });
    for (const f of fs.readdirSync(maps)) if (f.endsWith('.map')) fs.unlinkSync(path.join(maps, f));
    const walk = (dir: string) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) walk(p);
        else if (e.name.endsWith('.map')) {
          // the server needs positions and names only: the sources themselves stay out (smaller function bundle)
          try { const m = JSON.parse(fs.readFileSync(p, 'utf8')); delete m.sourcesContent; fs.writeFileSync(path.join(maps, e.name), JSON.stringify(m)); fs.unlinkSync(p); }
          catch { fs.renameSync(p, path.join(maps, e.name)); }
        }
      }
    };
    walk(out);
  },
});

export default defineConfig({
  plugins: [react(), keepMapsPrivate()],
  define: { __SABI_VERSION__: JSON.stringify(version), __SABI_BUILD__: JSON.stringify(buildId()) },
  build: { sourcemap: 'hidden' },
  server: { host: '127.0.0.1', port: 5173, strictPort: true, // keep the browser's Host header: the account API compares it with Origin to refuse cross-site requests
    proxy: { '/api': { target: 'http://127.0.0.1:8787', changeOrigin: false }, '/voice-sample.mp3': { target: 'http://127.0.0.1:8787', changeOrigin: false } } },
  test: { environment: 'jsdom', include: ['tests/**/*.test.ts?(x)'] },
} as any);
