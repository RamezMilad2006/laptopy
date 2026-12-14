import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import net from 'node:net';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

const freePort = () =>
  new Promise((resolve) => {
    const s = net.createServer().listen(0, () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });

/** Runs `node server.js` and resolves with its exit code and output. */
function runServer(env, ms = 25000) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['server.js'], {
      cwd: root,
      env: { ...process.env, NODE_ENV: 'development', GOOGLE_CLIENT_ID: '', ANTHROPIC_API_KEY: '', DEV_AUTH: 'false', ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error(`server.js did not exit within ${ms}ms; output so far:\n${out}`));
    }, ms);
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { out += d; });
    child.once('exit', (code) => {
      clearTimeout(timer);
      resolve({ code, out });
    });
  });
}

describe('the app has one store: PostgreSQL', () => {
  it('refuses to start when DATABASE_URL is missing, and says why', async () => {
    const port = await freePort();
    const { code, out } = await runServer({ PORT: String(port), DATABASE_URL: '' });
    assert.notEqual(code, 0, 'the process must exit with a failure, not boot on a local file');
    assert.match(out, /DATABASE_URL is required/);
    assert.match(out, /no local-file fallback/);
  });

  it('fails loudly when DATABASE_URL points at no database, instead of falling back', async () => {
    const port = await freePort();
    const { code, out } = await runServer({
      PORT: String(port),
      DATABASE_URL: 'postgres://laptopy:laptopy@127.0.0.1:59999/nothing',
      PGCONNECT_TIMEOUT: '3',
    });
    assert.notEqual(code, 0, 'a broken database connection must stop the boot, not serve a stale catalogue');
    assert.doesNotMatch(out, /918/);
  });
});
