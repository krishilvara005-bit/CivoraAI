import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from './app.js';
import { startCoLocatedBackend } from './backend-runner.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const port = Number(process.env.PORT || 8080);
let backend = process.env.BACKEND_URL || 'http://127.0.0.1:5000';
const dist = process.env.FRONTEND_DIST || path.resolve(here, '../../frontend/dist');

const isLocalBackend =
  !process.env.BACKEND_URL || /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/.test(process.env.BACKEND_URL);
const backendDir = path.resolve(here, '../../backend');

// Safety net: if Render runs `npm --prefix gateway start` directly instead of `npm start`,
// launch the co-located Flask backend automatically.
if (
  process.env.CIVORA_MANAGED !== '1' &&
  process.env.RENDER === 'true' &&
  isLocalBackend &&
  fs.existsSync(path.join(backendDir, 'wsgi.py'))
) {
  const backendPort = port === 5000 ? 5001 : Number(process.env.BACKEND_PORT || 5000);
  backend = `http://127.0.0.1:${backendPort}`;
  const statusFile = path.join(os.tmpdir(), `civora-backend-status-${process.pid}.txt`);
  process.env.CIVORA_BACKEND_STATUS_FILE = statusFile;
  const runner = startCoLocatedBackend({ backendDir, backendPort, statusFile });
  process.on('SIGTERM', () => runner.stop());
  process.on('SIGINT', () => runner.stop());
}

createApp({ backend, dist }).listen(port, () => {
  console.log(`CIVORA gateway on http://localhost:${port}  ->  ${backend}`);
});
