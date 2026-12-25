import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const backendDir = path.join(root, 'backend');
const gatewayDir = path.join(root, 'gateway');
const pydepsDir = path.join(backendDir, '.pydeps');
const isWin = process.platform === 'win32';

const gatewayPort = String(process.env.PORT || 8080);
let backendPort = String(process.env.BACKEND_PORT || 5000);
if (backendPort === gatewayPort) backendPort = String(Number(gatewayPort) + 1);
const isLocalBackend =
  !process.env.BACKEND_URL || /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/.test(process.env.BACKEND_URL);
const backendUrl = isLocalBackend ? `http://127.0.0.1:${backendPort}` : process.env.BACKEND_URL;

const statusFile = path.join(os.tmpdir(), `civora-backend-status-${process.pid}.txt`);
const writeStatus = (value) => {
  try {
    fs.writeFileSync(statusFile, String(value).slice(0, 64));
  } catch {
    /* ignore */
  }
};

const makeBackendEnv = () => {
  const sep = isWin ? ';' : ':';
  const existing = process.env.PYTHONPATH || '';
  const env = { ...process.env, FLASK_APP: 'wsgi', PYTHONUNBUFFERED: '1' };
  if (fs.existsSync(pydepsDir)) {
    env.PYTHONPATH = existing ? `${pydepsDir}${sep}${existing}` : pydepsDir;
  }
  return env;
};

const canExecute = (cmd, args = ['--version'], env = process.env) => {
  try {
    execFileSync(cmd, args, { stdio: 'ignore', env });
    return true;
  } catch {
    return false;
  }
};

const pickPython = (env) => {
  const venvPy = isWin
    ? path.join(backendDir, '.venv', 'Scripts', 'python.exe')
    : path.join(backendDir, '.venv', 'bin', 'python');
  if (fs.existsSync(venvPy)) return venvPy;

  const candidates = isWin ? ['python', 'py'] : ['python3', 'python'];
  return candidates.find((cmd) => canExecute(cmd, ['--version'], env)) || null;
};

const pickBackendArgs = (pyCmd, env) => {
  if (!isWin && canExecute(pyCmd, ['-c', 'import gunicorn'], env)) {
    return ['-m', 'gunicorn', '-b', `127.0.0.1:${backendPort}`, '-w', '1', '--threads', '4', '--timeout', '120', 'wsgi:app'];
  }
  return ['-m', 'flask', '--app', 'wsgi', 'run', '--host', '127.0.0.1', '--port', backendPort];
};

let shuttingDown = false;
let backendProcess = null;
let restartAttempts = 0;

const startBackend = () => {
  const backendEnv = makeBackendEnv();
  const pyCmd = pickPython(backendEnv);
  if (!pyCmd) {
    console.error('[Backend] ERROR: No Python interpreter found.');
    writeStatus('no_python');
    return;
  }
  if (!canExecute(pyCmd, ['-c', 'import flask'], backendEnv)) {
    console.error(`[Backend] ERROR: Flask is not importable by ${pyCmd}.`);
    writeStatus('missing_flask');
    return;
  }

  const args = pickBackendArgs(pyCmd, backendEnv);
  writeStatus('starting');
  console.log(`[Backend] Starting with ${pyCmd} ${args.join(' ')}`);

  backendProcess = spawn(pyCmd, args, {
    cwd: backendDir,
    stdio: 'inherit',
    env: backendEnv,
  });

  backendProcess.on('error', (err) => {
    console.error('[Backend] Failed to launch:', err.message);
    writeStatus('spawn_error');
  });

  backendProcess.on('exit', (code, signal) => {
    backendProcess = null;
    if (shuttingDown) return;
    console.error(`[Backend] Exited unexpectedly (code=${code}, signal=${signal}).`);
    writeStatus(`exited_${code ?? signal ?? 'unknown'}`);
    if (restartAttempts < 5) {
      restartAttempts += 1;
      const delayMs = restartAttempts * 2000;
      console.log(`[Backend] Restarting in ${delayMs / 1000}s (attempt ${restartAttempts}/5)...`);
      setTimeout(() => {
        if (!shuttingDown) startBackend();
      }, delayMs);
    }
  });
};

console.log('=== Starting Civora AI Platform ===');

if (isLocalBackend) {
  startBackend();
} else {
  writeStatus('external_backend_unreachable');
  console.log(`[Backend] Using external BACKEND_URL=${backendUrl}`);
}

console.log(`[Gateway] Starting on port ${gatewayPort} -> ${backendUrl}`);
const gatewayProcess = spawn('node', ['src/index.js'], {
  cwd: gatewayDir,
  stdio: 'inherit',
  env: {
    ...process.env,
    CIVORA_MANAGED: '1',
    CIVORA_BACKEND_STATUS_FILE: statusFile,
    PORT: gatewayPort,
    BACKEND_URL: backendUrl,
    FRONTEND_DIST: process.env.FRONTEND_DIST || path.join(root, 'frontend', 'dist'),
  },
});

gatewayProcess.on('error', (err) => {
  console.error('[Gateway] Failed to launch:', err.message);
  process.exit(1);
});

gatewayProcess.on('exit', (code) => {
  if (!shuttingDown) {
    shuttingDown = true;
    if (backendProcess) {
      try { backendProcess.kill('SIGTERM'); } catch {}
    }
    process.exit(code ?? 1);
  }
});

const cleanExit = () => {
  shuttingDown = true;
  console.log('\n[Civora] Stopping services...');
  if (backendProcess) {
    try { backendProcess.kill('SIGTERM'); } catch {}
  }
  if (gatewayProcess) {
    try { gatewayProcess.kill('SIGTERM'); } catch {}
  }
  try { fs.unlinkSync(statusFile); } catch {}
  process.exit(0);
};

process.on('SIGINT', cleanExit);
process.on('SIGTERM', cleanExit);
