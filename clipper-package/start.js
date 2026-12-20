const http = require('http');
const fs = require('fs');
const path = require('path');
const { exec } = require('child_process');

const root = path.join(__dirname, 'webapp');
const host = '127.0.0.1';
let lastActivity = Date.now();
const types = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json'
};

const server = http.createServer((request, response) => {
  lastActivity = Date.now();
  let pathname;
  try {
    pathname = decodeURIComponent(new URL(request.url, `http://${host}`).pathname);
  } catch {
    response.writeHead(400).end('Bad request');
    return;
  }

  if (request.method === 'GET' && pathname === '/__heartbeat') {
    response.writeHead(204, { 'Cache-Control': 'no-store' }).end();
    return;
  }

  const file = path.resolve(root, `.${pathname === '/' ? '/index.html' : pathname}`);
  if (!file.startsWith(root + path.sep)) {
    response.writeHead(403).end('Forbidden');
    return;
  }
  fs.readFile(file, (error, contents) => {
    if (error) {
      response.writeHead(error.code === 'ENOENT' ? 404 : 500).end('File unavailable');
      return;
    }
    response.setHeader('Content-Type', types[path.extname(file)] || 'application/octet-stream');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.end(contents);
  });
});

server.on('error', error => {
  console.error(`Nie można uruchomić serwera: ${error.message}`);
  process.exitCode = 1;
});

server.listen(0, host, () => {
  const url = `http://${host}:${server.address().port}`;
  console.log(`Clipper działa pod adresem ${url}`);
  console.log('Aby zamknąć aplikację, zamknij jej okno.');
  if (process.env.CLIPPER_NO_OPEN === '1') return;

  exec(`start "" msedge --app="${url}"`, error => {
    if (error) {
      console.error(`Nie udało się uruchomić Edge w trybie aplikacji: ${error.message}`);
      exec(`start "" "${url}"`, fallbackError => {
        if (fallbackError) console.error(`Otwórz ręcznie: ${url}`);
      });
    }
  });
});

const idleTimer = setInterval(() => {
  if (Date.now() - lastActivity <= 45000) return;
  console.log('Clipper zamknie lokalny serwer po bezczynności.');
  clearInterval(idleTimer);
  server.close();
}, 5000);
