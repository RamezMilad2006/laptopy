import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { startServer } from '../support/helpers.js';

/**
 * The static surface the real server.js used to cover in boot.test.js: the page, the CSP, the front-end
 * modules and the shared spec file. The app is booted through createApp with the tests' storage doubles,
 * because the real entry point now requires a live PostgreSQL (see boot.test.js).
 */
describe('static files and security headers', () => {
  let s;

  before(async () => { s = await startServer(); });
  after(async () => { await s.close(); });

  it('serves the page with a strict CSP', async () => {
    const res = await fetch(s.base);
    const html = await res.text();
    assert.equal(res.status, 200);
    assert.match(html, /<title>Laptopy/);

    const csp = res.headers.get('content-security-policy');
    assert.match(csp, /script-src 'self' https:\/\/accounts\.google\.com\/gsi\/client/);
    assert.ok(!/unsafe-eval|script-src[^;]*unsafe-inline/.test(csp), 'scripts must not allow inline/eval');
  });

  it('serves the front-end modules, the shared specs file, the 3D bundle and its still picture', async () => {
    const spec = await fetch(`${s.base}/shared/specs.js`);
    assert.match(spec.headers.get('content-type'), /javascript/);
    assert.equal((await fetch(`${s.base}/js/main.js`)).status, 200);

    const scene = await fetch(`${s.base}/vendor/laptop-scene.js`);
    assert.equal(scene.status, 200);
    assert.match(scene.headers.get('content-type'), /javascript/);
    assert.equal((await fetch(`${s.base}/assets/laptop-poster.webp`)).status, 200);
  });

  it('answers /healthz', async () => {
    assert.equal((await fetch(`${s.base}/healthz`)).status, 200);
  });
});
