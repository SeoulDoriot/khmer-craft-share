import http from 'node:http';
import { createReadStream, existsSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const staticDir = path.join(root, 'apps', 'web', 'dist', 'web', 'browser');
const apiHost = '127.0.0.1';
const apiPort = Number(process.env.API_PORT || 3001);
const port = Number(process.env.PORT || 8080);
const proxyPrefixes = ['/api', '/auth', '/health', '/ready', '/api-docs'];
const mime = {
  '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.html': 'text/html; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.map': 'application/json; charset=utf-8',
};

if (!existsSync(staticDir)) {
  throw new Error(`Build output missing: ${staticDir}. Run npm run build:deploy in apps/web first.`);
}

const shouldProxy = (pathname) => proxyPrefixes.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));

const server = http.createServer(async (request, response) => {
  const pathname = new URL(request.url ?? '/', `http://${request.headers.host ?? 'localhost'}`).pathname;
  if (shouldProxy(pathname)) {
    const upstream = http.request({
      hostname: apiHost, port: apiPort, path: request.url, method: request.method,
      headers: { ...request.headers, host: `${apiHost}:${apiPort}` },
    }, (upstreamResponse) => {
      response.writeHead(upstreamResponse.statusCode ?? 502, upstreamResponse.headers);
      upstreamResponse.pipe(response);
    });
    upstream.on('error', (error) => {
      if (!response.headersSent) response.writeHead(502, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ message: 'KhmerCraft API is unavailable', detail: error.message }));
    });
    request.pipe(upstream);
    return;
  }

  const requested = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  const candidate = path.resolve(staticDir, requested);
  const allowed = candidate === staticDir || candidate.startsWith(`${staticDir}${path.sep}`);
  let file = allowed ? candidate : path.join(staticDir, 'index.html');
  try {
    if (!(await stat(file)).isFile()) file = path.join(staticDir, 'index.html');
  } catch { file = path.join(staticDir, 'index.html'); }
  response.writeHead(200, { 'content-type': mime[path.extname(file)] ?? 'application/octet-stream', 'cache-control': file.endsWith('index.html') ? 'no-store' : 'public, max-age=86400' });
  createReadStream(file).pipe(response);
});

server.listen(port, '127.0.0.1', () => console.log(`KhmerCraft gateway ready at http://127.0.0.1:${port}`));
