import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const DIST_FILE = path.join(ROOT, 'dist', 'Indozuki-ServicePulse.html');
const BUILD_SCRIPT = path.join(ROOT, 'scripts', 'build.mjs');
const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';

function ensureBuilt() {
  if (!fs.existsSync(DIST_FILE)) {
    console.log('dist/Indozuki-ServicePulse.html not found — running build...');
    execFileSync(process.execPath, [BUILD_SCRIPT], { cwd: ROOT, stdio: 'inherit' });
  }
}

ensureBuilt();

const server = http.createServer((req, res) => {
  const urlPath = (req.url || '/').split('?')[0];

  if (urlPath === '/favicon.ico') {
    res.writeHead(204);
    res.end();
    return;
  }

  if (urlPath === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ status: 'ok' }));
    return;
  }

  try {
    ensureBuilt();
    const html = fs.readFileSync(DIST_FILE);
    const headers = {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-cache',
      'Content-Length': html.length,
    };
    if (urlPath === '/download-app') {
      headers['Content-Disposition'] = 'attachment; filename="Indozuki-ServicePulse.html"';
    }
    res.writeHead(200, headers);
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    res.end(html);
  } catch (err) {
    console.error('Failed to serve Indozuki-ServicePulse.html:', err);
    res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Internal Server Error');
  }
});

server.listen(PORT, HOST, () => {
  console.log(`Indozuki ServicePulse server listening on http://${HOST}:${PORT}`);
});

const shutdown = () => {
  server.close(() => process.exit(0));
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
