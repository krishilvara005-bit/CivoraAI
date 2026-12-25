import { execFileSync, execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const backendDir = path.join(root, 'backend');
const venvDir = path.join(backendDir, '.venv');
const isWin = process.platform === 'win32';
const npmCmd = isWin ? 'npm.cmd' : 'npm';

if (process.env.CIVORA_SKIP_POSTINSTALL === '1' && process.env.npm_lifecycle_event === 'postinstall') {
  console.log('Skipping postinstall (CIVORA_SKIP_POSTINSTALL=1).');
  process.exit(0);
}

const tryRun = (cmd, args, cwd = root) => {
  try {
    execFileSync(cmd, args, { cwd, stdio: 'inherit' });
    return true;
  } catch {
    return false;
  }
};

const canExecute = (cmd, args = ['--version']) => {
  try {
    execFileSync(cmd, args, { stdio: 'ignore' });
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

const installPythonDeps = () => {
  const sysPy = findSystemPython();
  if (!sysPy) {
    console.warn('[Backend] No python interpreter found; backend dependencies were not installed.');
    return;
  }

  let targetPy = sysPy;
  const venvPy = getVenvPython();

  if (fs.existsSync(venvPy) || tryRun(sysPy, ['-m', 'venv', venvDir], root)) {
    if (fs.existsSync(venvPy)) {
      targetPy = venvPy;
      console.log(`[Backend] Using virtualenv interpreter: ${targetPy}`);
    }
  }

  const extraFlags = targetPy === sysPy && !isWin ? [['--break-system-packages'], [], ['--user']] : [[]];
  const reqFile = path.join(backendDir, 'requirements.txt');
  const coreDeps = ['Flask>=3.0,<4', 'gunicorn>=22', 'python-dotenv>=1.0', 'anthropic>=0.40'];

  if (targetPy !== sysPy) {
    tryRun(targetPy, ['-m', 'pip', 'install', '--upgrade', 'pip'], root);
  }

  let installed = false;
  for (const flags of extraFlags) {
    if (tryRun(targetPy, ['-m', 'pip', 'install', '--no-cache-dir', ...flags, '-r', reqFile], root)) {
      installed = true;
      break;
    }
  }

  if (!installed) {
    console.warn('[Backend] Full requirements.txt install failed. Trying core API dependencies so backend can still start...');
    for (const flags of extraFlags) {
      if (tryRun(targetPy, ['-m', 'pip', 'install', '--no-cache-dir', ...flags, ...coreDeps], root)) {
        installed = true;
        break;
      }
    }
  }

  if (canExecute(targetPy, ['-c', 'import flask'])) {
    console.log('[Backend] Verified Flask is importable.');
  } else {
    console.error('[Backend] ERROR: Flask is still not importable after install attempts!');
    if (!installed) {
      console.error('[Backend] Ensure Python 3 and pip/venv are available in this environment.');
    }
  }
};

console.log('=== [1/4] Installing Frontend Dependencies ===');
execSync(`${npmCmd} --prefix frontend install`, { cwd: root, stdio: 'inherit' });

console.log('\n=== [2/4] Building Vite Frontend ===');
execSync(`${npmCmd} --prefix frontend run build`, { cwd: root, stdio: 'inherit' });

console.log('\n=== [3/4] Installing Gateway Dependencies ===');
execSync(`${npmCmd} --prefix gateway install`, { cwd: root, stdio: 'inherit' });

console.log('\n=== [4/4] Installing Python Backend Requirements ===');
installPythonDeps();

console.log('\n=== Civora AI Platform Build Complete ===');
