import { resolve } from 'node:path';
import { createServer as createHttpServer } from 'node:http';
import { gzipSync } from 'node:zlib';
import { build, createServer } from 'vite';

/** Serve the same module URLs so recovery tests can still intercept each import. */
export async function startEditorServer() {
  const server = await createServer({
    configFile: resolve('vite.renderer.config.ts'),
    logLevel: 'silent',
    server: { host: '127.0.0.1', port: 0 },
  });
  try {
    await server.listen();
    const address = server.httpServer?.address();
    if (!address || typeof address === 'string') throw new Error('Editor fixture server did not bind a TCP port.');
    // Each layer is lazy. Compiling main alone leaves the entire editor cold.
    // Warm the server without loading a page or creating a workspace.
    await Promise.all(['entry.ts', 'main.tsx', 'App.tsx'].map(file => server.warmupRequest('/src/renderer/' + file)));
    await server.waitForRequestsIdle();
    return { url: 'http://127.0.0.1:' + address.port, close: () => server.close() };
  } catch (error) {
    await server.close();
    throw error;
  }
}

export function bundledEditorUrl(): string {
  const url = process.env.AIMUSE_TEST_EDITOR_URL;
  if (!url || !/^http:\/\/127\.0\.0\.1:\d+$/u.test(url)) throw new Error('Missing local editor server from renderer setup.');
  return url;
}

// The full editor suites would otherwise fetch hundreds of source modules for
// each isolated page. Keep React's development checks and the real HTML, CSP,
// lazy entries, styles and browser boundary in a single run-scoped Vite build.
export async function startBundledEditorServer() {
  const result = await build({
    configFile: resolve('vite.renderer.config.ts'),
    mode: 'development',
    define: { 'process.env.NODE_ENV': JSON.stringify('development') },
    logLevel: 'silent',
    build: { write: false, sourcemap: false, minify: 'esbuild' },
  });
  if (!('output' in result)) throw new Error('Expected one renderer bundle.');
  const assets = new Map<string, { bytes: Buffer; type: string }>();
  for (const entry of result.output) {
    const type = entry.type === 'chunk' ? 'text/javascript' : entry.fileName.endsWith('.css') ? 'text/css'
      : entry.fileName === 'index.html' ? 'text/html' : 'application/octet-stream';
    const bytes = gzipSync(entry.type === 'chunk' ? entry.code : entry.source, { level: 1 });
    assets.set('/' + entry.fileName, { bytes, type });
  }
  if (!assets.has('/index.html')) throw new Error('Missing renderer entry.');
  // Serve compressed bytes straight to Chrome. Intercepting each asset in
  // Playwright inflates the bundle and re-encodes it for every new page.
  const server = createHttpServer((request, response) => {
    const path = request.url === '/' ? '/index.html' : request.url;
    const asset = request.method === 'GET' && path && assets.get(path);
    if (!asset || request.headers.host !== '127.0.0.1:' + request.socket.localPort) {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, {
      'Content-Type': asset.type, 'Content-Encoding': 'gzip',
      'Content-Length': asset.bytes.length, 'Cache-Control': 'no-store',
    }).end(asset.bytes);
  });
  await new Promise<void>((done, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', done);
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Editor fixture server did not bind a TCP port.');
  return {
    url: 'http://127.0.0.1:' + address.port,
    close: () => new Promise<void>((done, reject) => server.close(error => error ? reject(error) : done())),
  };
}
