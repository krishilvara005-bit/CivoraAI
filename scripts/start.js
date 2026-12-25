import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const backendDir = path.join(root, 'backend');
const gatewayDir = path.join(root, 'gateway');
const isWin = process.platform === 'win32';

const gatewayPort = String(process.env.PORT || 8080);
const backendPort = String(process.env.BACKEND_PORT || 5000);
const backendUrl = process.env.BACKEND_URL || `http://127.0.0.1:${backendPort}`;

const canExecute = (cmd, args = ['--version']) => {
  try {
    execFileSync(cmd, args, { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
};

const pickPython = () => {
  const venvPy = isWin
    ? path.join(backendDir, '.venv', 'Scripts', 'python.exe')
    : path.join(backendDir, '.venv', 'bin', 'python');
  if (fs.existsSync(venvPy)) return venvPy;

  const candidates = isWin ? ['python', 'py'] : ['python3', 'python'];
  return candidates.find((cmd) => canExecute(cmd)) || null;
};

const pickBackendArgs = (pyCmd) => {
  if (!isWin && canExecute(pyCmd, ['-c', 'import gunicorn'])) {
    return ['-m', 'gunicorn', '-b', `127.0.0.1:${backendPort}`, '-w', '1', '--threads', '4', '--timeout', '120', 'wsgi:app'];
  }
  return ['-m', 'flask', '--app', 'wsgi', 'run', '--host', '127.0.0.1', '--port', backendPort];
};

let shuttingDown = false;
let backendProcess = null;
let restartAttempts = 0;

const startBackend = () => {
  const pyCmd = pickPython();
  if (!pyCmd) {
    console.error('[Backend] ERROR: No Python interpreter found.');
    return;
  }

  const args = pickBackendArgs(pyCmd);
  console.log(`[Backend] Starting with ${pyCmd} ${args.join(' ')}`);

  backendProcess = spawn(pyCmd, args, {
    cwd: backendDir,
    stdio: 'inherit',
    env: { ...process.env, FLASK_APP: 'wsgi', PYTHONUNBUFFERED: '1' },
  });

  backendProcess.on('error', (err) => {
    console.error('[Backend] Failed to launch:', err.message);
  });

  backendProcess.on('exit', (code, signal) => {
    backendProcess = null;
    if (shuttingDown) return;
    console.error(`[Backend] Exited unexpectedly (code=${code}, signal=${signal}).`);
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

// If BACKEND_URL points to an external service, skip starting a local Flask backend.
if (!process.env.BACKEND_URL || /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/.test(process.env.BACKEND_URL)) {
  startBackend();
} else {
  console.log(`[Backend] Using external BACKEND_URL=${process.env.BACKEND_URL}`);
}

console.log(`[Gateway] Starting on port ${gatewayPort} -> ${backendUrl}`);
const gatewayProcess = spawn('node', ['src/index.js'], {
  cwd: gatewayDir,
  stdio: 'inherit',
  env: {
    ...process.env,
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
  process.exit(0);
};

process.on('SIGINT', cleanExit);
process.on('SIGTERM', cleanExit);
