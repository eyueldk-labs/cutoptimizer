import { readdir, readFile, mkdir, writeFile } from 'node:fs/promises';
import { extname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../dist-site', import.meta.url));
const out = fileURLToPath(new URL('../dist/worker.js', import.meta.url));
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.txt': 'text/plain; charset=utf-8',
};

async function walk(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  const files = await Promise.all(entries.map((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)])));
  return files.flat();
}

let found;
try {
  found = await walk(root);
} catch {
  throw new Error('No dist-site folder. Run pnpm build first.');
}

const files = {};
for (const file of found) {
  if (file.endsWith('.map')) continue;
  const type = TYPES[extname(file)];
  if (!type) throw new Error(`No content type for ${file}`);
  files[`/${relative(root, file).split(sep).join('/')}`] = { type, body: (await readFile(file)).toString('base64') };
}
if (!files['/index.html']) throw new Error('dist-site has no index.html');

// Vite names everything under /assets/ by content hash, so those files never change and can be cached for good.
const worker = `const FILES = ${JSON.stringify(files)};
const decoded = new Map();
function body(path) {
  if (!decoded.has(path)) decoded.set(path, Uint8Array.from(atob(FILES[path].body), (c) => c.charCodeAt(0)));
  return decoded.get(path);
}
export default {
  fetch(request) {
    const url = new URL(request.url);
    let path = url.pathname.endsWith('/') ? url.pathname + 'index.html' : url.pathname;
    if (!FILES[path]) path = '/index.html';
    const cache = path.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache';
    return new Response(request.method === 'HEAD' ? null : body(path), {
      headers: {
        'content-type': FILES[path].type,
        'cache-control': cache,
        'x-content-type-options': 'nosniff',
        'referrer-policy': 'strict-origin-when-cross-origin',
      },
    });
  },
};
`;
await mkdir(fileURLToPath(new URL('../dist', import.meta.url)), { recursive: true });
await writeFile(out, worker);
console.log(`Built dist/worker.js with ${Object.keys(files).length} files (${(worker.length / 1024).toFixed(0)} KiB)`);
