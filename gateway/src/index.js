import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from './app.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const port = Number(process.env.PORT || 8080);
let backend = process.env.BACKEND_URL || 'http://127.0.0.1:5000';
const dist = process.env.FRONTEND_DIST || path.resolve(here, '../../frontend/dist');

const isLocalBackend = !process.env.BACKEND_URL || /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/.test(process.env.BACKEND_URL);
const backendDir = path.resolve(here, '../../backend');

// Safety net: if a host (e.g. Render) runs `npm --prefix gateway start` directly instead of `npm start`,
// launch the co-located Flask backend automatically.
if (
  process.env.CIVORA_MANAGED !== '1' &&
  process.env.RENDER === 'true' &&
  isLocalBackend &&
  fs.existsSync(path.join(backendDir, 'wsgi.py'))
) {
  const isWin = process.platform === 'win32';
  const backendPort = String(port === 5000 ? 5001 : Number(process.env.BACKEND_PORT || 5000));
  backend = `http://127.0.0.1:${backendPort}`;
  const statusFile = path.join(os.tmpdir(), `civora-backend-status-${process.pid}.txt`);
  process.env.CIVORA_BACKEND_STATUS_FILE = statusFile;
  const writeStatus = (v) => {
    try { fs.writeFileSync(statusFile, String(v).slice(0, 64)); } catch {}
  };

  const pydepsDir = path.join(backendDir, '.pydeps');
  const sep = isWin ? ';' : ':';
  const env = { ...process.env, FLASK_APP: 'wsgi', PYTHONUNBUFFERED: '1' };
  if (fs.existsSync(pydepsDir)) {
    env.PYTHONPATH = env.PYTHONPATH ? `${pydepsDir}${sep}${env.PYTHONPATH}` : pydepsDir;
  }

  const canRun = (cmd, args) => {
    try { execFileSync(cmd, args, { stdio: 'ignore', env }); return true; } catch { return false; }
  };
  const venvPy = isWin
    ? path.join(backendDir, '.venv', 'Scripts', 'python.exe')
    : path.join(backendDir, '.venv', 'bin', 'python');
  const pyCmd = fs.existsSync(venvPy) ? venvPy : (isWin ? ['python', 'py'] : ['python3', 'python']).find((c) => canRun(c, ['--version']));

  if (!pyCmd) {
    console.error('[Backend] ERROR: No Python interpreter found.');
    writeStatus('no_python');
  } else if (!canRun(pyCmd, ['-c', 'import flask'])) {
    console.error(`[Backend] ERROR: Flask is not importable by ${pyCmd}.`);
    writeStatus('missing_flask');
  } else {
    const args = !isWin && canRun(pyCmd, ['-c', 'import gunicorn'])
      ? ['-m', 'gunicorn', '-b', `127.0.0.1:${backendPort}`, '-w', '1', '--threads', '4', '--timeout', '120', 'wsgi:app']
      : ['-m', 'flask', '--app', 'wsgi', 'run', '--host', '127.0.0.1', '--port', backendPort];
    writeStatus('starting_from_gateway');
    console.log(`[Backend] Starting co-located backend with ${pyCmd} ${args.join(' ')}`);
    const bp = spawn(pyCmd, args, { cwd: backendDir, stdio: 'inherit', env });
    bp.on('exit', (code, signal) => writeStatus(`exited_${code ?? signal ?? 'unknown'}`));
    process.on('SIGTERM', () => { try { bp.kill('SIGTERM'); } catch {} });
    process.on('SIGINT', () => { try { bp.kill('SIGTERM'); } catch {} });
  }
}

createApp({ backend, dist }).listen(port, () => {
  console.log(`CIVORA gateway on http://localhost:${port}  ->  ${backend}`);
});
