import { execFileSync, execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const backendDir = path.join(root, 'backend');
const venvDir = path.join(backendDir, '.venv');
const pydepsDir = path.join(backendDir, '.pydeps');
const isWin = process.platform === 'win32';
const npmCmd = isWin ? 'npm.cmd' : 'npm';

if (process.env.CIVORA_SKIP_POSTINSTALL === '1' && process.env.npm_lifecycle_event === 'postinstall') {
  console.log('Skipping postinstall (CIVORA_SKIP_POSTINSTALL=1).');
  process.exit(0);
}

const tryRun = (cmd, args, options = {}) => {
  try {
    execFileSync(cmd, args, { cwd: root, stdio: 'inherit', ...options });
    return true;
  } catch {
    return false;
  }
};

const canExecute = (cmd, args = ['--version'], env = process.env) => {
  try {
    execFileSync(cmd, args, { stdio: 'ignore', env });
    return true;
  } catch {
    return false;
  }
};

const findSystemPython = () => {
  const candidates = isWin ? ['python', 'py'] : ['python3', 'python'];
  return candidates.find((cmd) => canExecute(cmd)) || null;
};

const getVenvPython = () =>
  isWin ? path.join(venvDir, 'Scripts', 'python.exe') : path.join(venvDir, 'bin', 'python');

const buildEnvWithPydeps = () => {
  const sep = isWin ? ';' : ':';
  const existing = process.env.PYTHONPATH || '';
  return {
    ...process.env,
    PYTHONPATH: existing ? `${pydepsDir}${sep}${existing}` : pydepsDir,
  };
};

const isBackendReady = (pyCmd, env) =>
  isWin ? canExecute(pyCmd, ['-c', 'import flask'], env) : canExecute(pyCmd, ['-c', 'import flask, gunicorn'], env);

const installPythonDeps = () => {
  const sysPy = findSystemPython();
  if (!sysPy) {
    console.error('[Backend] ERROR: No python interpreter found in PATH.');
    return;
  }
  console.log(`[Backend] System Python: ${sysPy}`);

  const venvPy = getVenvPython();
  const reqFile = path.join(backendDir, 'requirements.txt');
  const coreDeps = ['Flask>=3.0,<4', 'gunicorn>=22', 'python-dotenv>=1.0', 'anthropic>=0.40'];

  // Fast path: skip reinstalling when postinstall already ran right before `npm run build`.
  if (fs.existsSync(venvPy) && isBackendReady(venvPy, process.env)) {
    console.log(`[Backend] Already ready in virtualenv: ${venvPy}`);
    return;
  }
  if (fs.existsSync(pydepsDir) && isBackendReady(sysPy, buildEnvWithPydeps())) {
    console.log(`[Backend] Already ready in ${pydepsDir}`);
    return;
  }

  // Prefer a project-local virtualenv so packages stay inside the project dir on Render.
  if (fs.existsSync(venvPy) || tryRun(sysPy, ['-m', 'venv', venvDir])) {
    if (fs.existsSync(venvPy)) {
      console.log(`[Backend] Installing requirements into virtualenv: ${venvDir}`);
      if (!tryRun(venvPy, ['-m', 'pip', 'install', '--no-cache-dir', '-r', reqFile])) {
        console.warn('[Backend] Full requirements.txt failed in venv; installing core API deps...');
        tryRun(venvPy, ['-m', 'pip', 'install', '--no-cache-dir', ...coreDeps]);
      }
      if (isBackendReady(venvPy, process.env)) {
        console.log('[Backend] Verified Flask/Gunicorn ready in virtualenv.');
        return;
      }
    }
  }

  // Fallback: install directly into backend/.pydeps via --target (no venv needed, avoids PEP 668,
  // and stays inside the project directory so Render carries it from build to runtime).
  console.log(`[Backend] Virtualenv unavailable or incomplete; installing into ${pydepsDir}`);
  fs.mkdirSync(pydepsDir, { recursive: true });
  if (!tryRun(sysPy, ['-m', 'pip', 'install', '--no-cache-dir', '--upgrade', '--target', pydepsDir, '-r', reqFile])) {
    console.warn('[Backend] Full requirements.txt failed with --target; installing core API deps...');
    tryRun(sysPy, ['-m', 'pip', 'install', '--no-cache-dir', '--upgrade', '--target', pydepsDir, ...coreDeps]);
  }
  if (isBackendReady(sysPy, buildEnvWithPydeps())) {
    console.log(`[Backend] Verified Flask/Gunicorn ready in ${pydepsDir}.`);
    return;
  }

  // Last resort: standard pip install (with --break-system-packages on Debian Bookworm if needed).
  const extraFlags = isWin ? [[]] : [['--break-system-packages'], [], ['--user']];
  for (const flags of extraFlags) {
    if (tryRun(sysPy, ['-m', 'pip', 'install', '--no-cache-dir', ...flags, ...coreDeps])) {
      break;
    }
  }
  if (isBackendReady(sysPy, process.env)) {
    console.log('[Backend] Verified Flask/Gunicorn ready in system Python.');
  } else {
    console.error('[Backend] ERROR: Flask/Gunicorn still not importable after all install attempts.');
  }
};

console.log('=== [1/4] Installing Frontend Dependencies ===');
execSync(`${npmCmd} --prefix frontend install --include=dev`, { cwd: root, stdio: 'inherit' });

console.log('\n=== [2/4] Building Vite Frontend ===');
execSync(`${npmCmd} --prefix frontend run build`, { cwd: root, stdio: 'inherit' });

console.log('\n=== [3/4] Installing Gateway Dependencies ===');
execSync(`${npmCmd} --prefix gateway install`, { cwd: root, stdio: 'inherit' });

console.log('\n=== [4/4] Installing Python Backend Requirements ===');
installPythonDeps();

console.log('\n=== Civora AI Platform Build Complete ===');
