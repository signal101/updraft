// Preview/production entry.
//
// The hosting platform boots this project with:
//   npm run dev --host 0.0.0.0 --port 3000
//
// Serving that with Vite's dev server means thousands of on-demand module
// transforms per page load — minutes of load time for this app. The committed
// production build in dist/ is always current at ship time, so we serve that
// instead: the Hono server (dist/boot.js) answers both the API and the
// pre-built, minified, compressed static bundle. Vite dev remains available
// for real development via `npm run dev:vite`.

import { existsSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const portIdx = args.indexOf('--port');
const port = portIdx >= 0 && args[portIdx + 1] ? args[portIdx + 1] : process.env.PORT || '3000';

const boot = path.join(root, 'dist', 'boot.js');
let child;
if (existsSync(boot)) {
  child = spawn(process.execPath, [boot], {
    cwd: root,
    stdio: 'inherit',
    env: { ...process.env, NODE_ENV: 'production', PORT: String(port) },
  });
} else {
  // No build present (fresh checkout) — fall back to the real dev server.
  child = spawn('npx', ['vite', '--host', '0.0.0.0', '--port', String(port)], {
    cwd: root,
    stdio: 'inherit',
  });
}
child.on('exit', (code) => process.exit(code ?? 0));
process.on('SIGTERM', () => child.kill('SIGTERM'));
process.on('SIGINT', () => child.kill('SIGINT'));
