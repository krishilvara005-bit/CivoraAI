import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createStatusWriter, startCoLocatedBackend } from '../gateway/src/backend-runner.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const backendDir = path.join(root, 'backend');
const gatewayDir = path.join(root, 'gateway');

const gatewayPort = String(process.env.PORT || 8080);
let backendPort = String(process.env.BACKEND_PORT || 5000);
if (backendPort === gatewayPort) backendPort = String(Number(gatewayPort) + 1);

const isLocalBackend =
  !process.env.BACKEND_URL || /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/.test(process.env.BACKEND_URL);
const backendUrl = isLocalBackend ? `http://127.0.0.1:${backendPort}` : process.env.BACKEND_URL;

const statusFile = path.join(os.tmpdir(), `civora-backend-status-${process.pid}.txt`);
const writeStatus = createStatusWriter(statusFile);

console.log('=== Starting Civora AI Platform ===');

let backendRunner = null;
if (isLocalBackend) {
  backendRunner = startCoLocatedBackend({ backendDir, backendPort, statusFile });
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
  if (backendRunner) backendRunner.stop();
  process.exit(1);
});

gatewayProcess.on('exit', (code) => {
  if (backendRunner) backendRunner.stop();
  process.exit(code ?? 1);
});

const cleanExit = () => {
  console.log('\n[Civora] Stopping services...');
  if (backendRunner) backendRunner.stop();
  try { gatewayProcess.kill('SIGTERM'); } catch {}
  try { fs.unlinkSync(statusFile); } catch {}
  process.exit(0);
};

process.on('SIGINT', cleanExit);
process.on('SIGTERM', cleanExit);
