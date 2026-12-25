import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const isWin = process.platform === 'win32';
const CORE_DEPS = ['Flask>=3.0,<4', 'gunicorn>=22', 'python-dotenv>=1.0', 'anthropic>=0.40'];
// Install RapidOCR's deps using opencv-python-headless on Linux so libGL.so.1 is not required.
const OCR_BASE_DEPS = [
  'pymupdf>=1.24',
  'pillow>=10',
  'numpy>=1.26',
  'onnxruntime>=1.16',
  'pyclipper',
  'PyYAML',
  'Shapely',
  'six',
  'tqdm',
  isWin ? 'opencv-python>=4.8' : 'opencv-python-headless>=4.8',
];
const OCR_PKG = 'rapidocr-onnxruntime>=1.3';

export function createStatusWriter(statusFile) {
  return (value) => {
    try {
      fs.writeFileSync(statusFile, String(value).slice(0, 64));
    } catch {
      /* ignore */
    }
  };
}

export function canExecute(cmd, args = ['--version'], env = process.env) {
  try {
    execFileSync(cmd, args, { stdio: 'ignore', env });
    return true;
  } catch {
    return false;
  }
}

export function isOcrReady(py, env) {
  return canExecute(py, ['-c', 'import cv2, fitz, PIL, numpy; from rapidocr_onnxruntime import RapidOCR'], env);
}

export function makeBackendEnv(pydepsDir, ocrStatusFile = null) {
  const sep = isWin ? ';' : ':';
  const existing = process.env.PYTHONPATH || '';
  const env = {
    ...process.env,
    FLASK_APP: 'wsgi',
    PYTHONUNBUFFERED: '1',
    OMP_NUM_THREADS: process.env.OMP_NUM_THREADS || '1',
    OPENBLAS_NUM_THREADS: process.env.OPENBLAS_NUM_THREADS || '1',
    MKL_NUM_THREADS: process.env.MKL_NUM_THREADS || '1',
  };
  if (pydepsDir && fs.existsSync(pydepsDir)) {
    env.PYTHONPATH = existing ? `${pydepsDir}${sep}${existing}` : pydepsDir;
  }
  if (ocrStatusFile) {
    env.CIVORA_OCR_STATUS_FILE = ocrStatusFile;
  }
  return env;
}

export function listPythonCandidates(backendDir) {
  const out = [];
  const venvPy = isWin
    ? path.join(backendDir, '.venv', 'Scripts', 'python.exe')
    : path.join(backendDir, '.venv', 'bin', 'python');
  if (fs.existsSync(venvPy)) out.push(venvPy);
  for (const c of isWin ? ['python', 'py'] : ['python3', 'python']) {
    if (canExecute(c, ['--version'])) out.push(c);
  }
  return [...new Set(out)];
}

export function findPythonWithFlask(backendDir, pydepsDir, ocrStatusFile = null) {
  const envWithDeps = makeBackendEnv(pydepsDir, ocrStatusFile);
  for (const py of listPythonCandidates(backendDir)) {
    if (canExecute(py, ['-c', 'import flask'], envWithDeps)) return { py, env: envWithDeps };
    if (canExecute(py, ['-c', 'import flask'], process.env)) return { py, env: makeBackendEnv(null, ocrStatusFile) };
  }
  return null;
}

async function ensurePipForPython(py, env, writeStatus) {
  if (canExecute(py, ['-m', 'pip', '--version'], env)) return true;

  if (writeStatus) writeStatus('bootstrapping_pip');
  console.log(`[Backend] pip missing for ${py}; trying ensurepip...`);
  try {
    execFileSync(py, ['-m', 'ensurepip', '--upgrade'], { stdio: 'inherit', env });
    if (canExecute(py, ['-m', 'pip', '--version'], env)) return true;
  } catch {
    /* fall through to get-pip.py */
  }

  console.log('[Backend] ensurepip unavailable; downloading get-pip.py...');
  const getPipPath = path.join(os.tmpdir(), `get-pip-${process.pid}.py`);
  try {
    const res = await fetch('https://bootstrap.pypa.io/get-pip.py', { signal: AbortSignal.timeout(30_000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    fs.writeFileSync(getPipPath, await res.text());
    const flagSets = isWin ? [[]] : [['--break-system-packages'], ['--user'], []];
    for (const flags of flagSets) {
      try {
        execFileSync(py, [getPipPath, '--no-warn-script-location', ...flags], { stdio: 'inherit', env });
        if (canExecute(py, ['-m', 'pip', '--version'], env)) return true;
      } catch {
        /* try next flag set */
      }
    }
  } catch (err) {
    console.error('[Backend] Failed to bootstrap pip:', err.message);
  } finally {
    try { fs.unlinkSync(getPipPath); } catch {}
  }
  return false;
}

function runAsync(cmd, args, env) {
  return new Promise((resolve) => {
    const p = spawn(cmd, args, { stdio: 'inherit', env });
    p.on('error', () => resolve(false));
    p.on('exit', (code) => resolve(code === 0));
  });
}

async function installOcrInBackground(py, env, pydepsDir, writeOcrStatus) {
  if (isOcrReady(py, env)) {
    writeOcrStatus('ready');
    return;
  }

  writeOcrStatus('installing');
  console.log(`[Backend] Drawing reader not found; installing headless OCR deps into ${pydepsDir}...`);
  fs.mkdirSync(pydepsDir, { recursive: true });

  const hasPip = await ensurePipForPython(py, env, null);
  if (!hasPip) {
    writeOcrStatus('pip_missing');
    return;
  }

  const targetArgs = ['--no-cache-dir', '--prefer-binary', '--target', pydepsDir];
  const baseOk = await runAsync(py, ['-m', 'pip', 'install', ...targetArgs, ...OCR_BASE_DEPS], env);
  if (!baseOk) {
    console.error('[Backend] OCR base dependency install failed.');
    writeOcrStatus('failed_base');
    return;
  }
  const ocrOk = await runAsync(py, ['-m', 'pip', 'install', ...targetArgs, '--no-deps', OCR_PKG], env);
  if (!ocrOk) {
    console.error('[Backend] rapidocr-onnxruntime install failed.');
    writeOcrStatus('failed_ocr');
    return;
  }

  if (isOcrReady(py, env)) {
    console.log('[Backend] Drawing reader (RapidOCR + PyMuPDF + headless OpenCV) is ready.');
    writeOcrStatus('ready');
  } else {
    console.error('[Backend] Drawing reader still failed to import after install.');
    writeOcrStatus('failed_import');
  }
}

async function selfHealCoreDeps(backendDir, pydepsDir, ocrStatusFile, writeStatus) {
  const candidates = listPythonCandidates(backendDir);
  if (!candidates.length) {
    writeStatus('no_python');
    return null;
  }
  // Prefer system Python (last candidate if venv is first) for --target .pydeps installs.
  const py = candidates[candidates.length - 1];
  fs.mkdirSync(pydepsDir, { recursive: true });
  const env = makeBackendEnv(pydepsDir, ocrStatusFile);

  const hasPip = await ensurePipForPython(py, env, writeStatus);
  if (!hasPip) {
    writeStatus('pip_missing');
    return null;
  }

  writeStatus('installing_core_deps');
  console.log(`[Backend] Installing core Flask dependencies into ${pydepsDir}...`);
  try {
    execFileSync(py, ['-m', 'pip', 'install', '--no-cache-dir', '--prefer-binary', '--target', pydepsDir, ...CORE_DEPS], {
      stdio: 'inherit',
      env,
    });
  } catch (err) {
    console.error('[Backend] Core dependency install failed:', err.message);
    writeStatus('pip_install_failed');
    return null;
  }

  const found = findPythonWithFlask(backendDir, pydepsDir, ocrStatusFile);
  if (!found) writeStatus('missing_flask_after_install');
  return found;
}

export function startCoLocatedBackend({ backendDir, backendPort, statusFile, onProcess }) {
  const pydepsDir = path.join(backendDir, '.pydeps');
  const ocrStatusFile = path.join(os.tmpdir(), `civora-ocr-status-${process.pid}.txt`);
  const writeStatus = createStatusWriter(statusFile);
  const writeOcrStatus = createStatusWriter(ocrStatusFile);
  let shuttingDown = false;
  let active = null;
  let restartAttempts = 0;
  let ocrInstallStarted = false;

  const setActive = (proc) => {
    active = proc;
    if (onProcess) onProcess(proc);
  };

  const launch = ({ py, env }) => {
    const args =
      !isWin && canExecute(py, ['-c', 'import gunicorn'], env)
        ? ['-m', 'gunicorn', '-b', `127.0.0.1:${backendPort}`, '-w', '1', '--threads', '4', '--timeout', '120', 'wsgi:app']
        : ['-m', 'flask', '--app', 'wsgi', 'run', '--host', '127.0.0.1', '--port', String(backendPort)];

    writeStatus('starting');
    console.log(`[Backend] Starting with ${py} ${args.join(' ')}`);

    const proc = spawn(py, args, { cwd: backendDir, stdio: 'inherit', env });
    setActive(proc);

    if (!ocrInstallStarted) {
      ocrInstallStarted = true;
      installOcrInBackground(py, env, pydepsDir, writeOcrStatus).catch((err) => {
        console.error('[Backend] Unexpected OCR install error:', err.message);
        writeOcrStatus('failed');
      });
    }

    proc.on('error', (err) => {
      console.error('[Backend] Failed to launch:', err.message);
      writeStatus('spawn_error');
    });

    proc.on('exit', (code, signal) => {
      setActive(null);
      if (shuttingDown) return;
      console.error(`[Backend] Exited unexpectedly (code=${code}, signal=${signal}).`);
      writeStatus(`exited_${code ?? signal ?? 'unknown'}`);
      if (restartAttempts < 5) {
        restartAttempts += 1;
        const delayMs = restartAttempts * 2000;
        console.log(`[Backend] Restarting in ${delayMs / 1000}s (attempt ${restartAttempts}/5)...`);
        setTimeout(() => {
          if (!shuttingDown) start();
        }, delayMs);
      }
    });
  };

  const start = async () => {
    if (shuttingDown) return;
    if (!listPythonCandidates(backendDir).length) {
      console.error('[Backend] ERROR: No Python interpreter found.');
      writeStatus('no_python');
      return;
    }

    let found = findPythonWithFlask(backendDir, pydepsDir, ocrStatusFile);
    if (!found) {
      console.warn('[Backend] Flask not found at startup; attempting one-time core install...');
      found = await selfHealCoreDeps(backendDir, pydepsDir, ocrStatusFile, writeStatus);
    }
    if (found && !shuttingDown) launch(found);
  };

  start();

  return {
    stop() {
      shuttingDown = true;
      if (active) {
        try { active.kill('SIGTERM'); } catch {}
      }
      try { fs.unlinkSync(ocrStatusFile); } catch {}
    },
  };
}
