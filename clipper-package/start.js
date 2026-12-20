const http = require('http');
const fs = require('fs');
const path = require('path');
const { exec, spawn } = require('child_process');

const root = path.join(__dirname, 'webapp');
const host = '127.0.0.1';
let lastActivity = Date.now();
let hotkeyProcess = null;
const toggleListeners = new Set();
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

  if (request.method === 'GET' && pathname === '/__events') {
    response.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      'Connection': 'keep-alive'
    });
    response.write(': connected\n\n');
    toggleListeners.add(response);
    request.on('close', () => toggleListeners.delete(response));
    return;
  }

  if ((request.method === 'GET' || request.method === 'POST') && pathname === '/__toggle') {
    response.writeHead(204).end();
    for (const listener of toggleListeners) listener.write('event: toggle\ndata: 1\n\n');
    return;
  }

  if (request.method === 'POST' && pathname === '/__shortcut') {
    let body = '';
    request.on('data', chunk => body += chunk);
    request.on('end', () => {
      try {
        const shortcut = JSON.parse(body);
        startGlobalHotkey(shortcut);
        response.writeHead(204).end();
      } catch (error) {
        response.writeHead(400).end(error.message);
      }
    });
    return;
  }

  if (request.method === 'POST' && (pathname === '/__recording-started' || pathname === '/__recording-stopped')) {
    const starting = pathname === '/__recording-started';
    response.writeHead(204).end();
    const sound = starting ? 'Asterisk' : 'Exclamation';
    spawn('powershell.exe', [
      '-NoProfile',
      '-WindowStyle',
      'Hidden',
      '-Command',
      `[System.Media.SystemSounds]::${sound}.Play()`
    ], { windowsHide: true, stdio: 'ignore' });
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
  startGlobalHotkey({ ctrl: true, alt: true, shift: false, key: 'C' });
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

function keyToVirtualKey(key) {
  if (/^[A-Z]$/.test(key)) return key.charCodeAt(0);
  if (/^[0-9]$/.test(key)) return key.charCodeAt(0);
  const match = /^F([1-9]|1[0-2])$/.exec(key);
  if (match) return 111 + Number(match[1]);
  const named = {
    'ESCAPE': 27,
    'SPACE': 32,
    'ENTER': 13,
    'TAB': 9,
    'BACKSPACE': 8,
    'DELETE': 46,
    'INSERT': 45,
    'HOME': 36,
    'END': 35,
    'PAGEUP': 33,
    'PAGEDOWN': 34,
    'ARROWUP': 38,
    'ARROWDOWN': 40,
    'ARROWLEFT': 37,
    'ARROWRIGHT': 39
  };
  return named[key] || key.charCodeAt(0);
}

function startGlobalHotkey(shortcut) {
  if (hotkeyProcess) {
    hotkeyProcess.kill();
    hotkeyProcess = null;
  }

  const vk = keyToVirtualKey(String(shortcut.key || 'C').toUpperCase());
  let modifiers = 0;
  if (shortcut.alt) modifiers |= 1;
  if (shortcut.ctrl) modifiers |= 2;
  if (shortcut.shift) modifiers |= 4;
  if (!modifiers) modifiers = 2;

  const port = server.address()?.port;
  if (!port) return;

  const script = `
Add-Type -TypeDefinition @'
using System;
using System.Net;
using System.Runtime.InteropServices;
using System.Windows.Forms;
public class ClipperHotkeyForm : Form {
  [DllImport("user32.dll")]
  public static extern bool RegisterHotKey(IntPtr hWnd, int id, uint fsModifiers, uint vk);
  [DllImport("user32.dll")]
  public static extern bool UnregisterHotKey(IntPtr hWnd, int id);
  protected override void WndProc(ref Message m) {
    if (m.Msg == 0x0312) {
      try { using (var client = new WebClient()) { client.DownloadString("http://127.0.0.1:${port}/__toggle"); } } catch {}
    }
    base.WndProc(ref m);
  }
  protected override void OnFormClosing(FormClosingEventArgs e) {
    UnregisterHotKey(this.Handle, 1);
    base.OnFormClosing(e);
  }
}
'@ -ReferencedAssemblies System.Windows.Forms
$form = New-Object ClipperHotkeyForm
$form.ShowInTaskbar = $false
$form.Visible = $false
$form.CreateHandle() | Out-Null
$ok = [ClipperHotkeyForm]::RegisterHotKey($form.Handle, 1, ${modifiers}, ${vk})
"hotkey ok=$ok mods=${modifiers} vk=${vk}" | Set-Content -Encoding ascii "${__dirname}\\global-hotkey.log"
if (-not $ok) { exit 1 }
[Windows.Forms.Application]::Run($form)
`;

  hotkeyProcess = spawn('powershell.exe', ['-NoProfile', '-STA', '-WindowStyle', 'Hidden', '-Command', script], {
    windowsHide: true,
    stdio: 'ignore'
  });
}
