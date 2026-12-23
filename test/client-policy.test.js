import { test } from 'node:test';
import assert from 'node:assert/strict';
import { externalUrl, allowedNavigation, serverOrigin, windowOptions } from '../electron/client-policy.js';

test('desktop client accepts only an HTTPS server origin', () => {
  assert.equal(serverOrigin('https://notes.example.com/'), 'https://notes.example.com');
  for (const bad of ['http://notes.example.com', 'file:///tmp/index.html', 'https://example.com/path', 'https://user:password@example.com/', 'javascript:alert(1)']) {
    assert.throws(() => serverOrigin(bad), bad);
  }
});

test('unpackaged desktop can use an explicit loopback development server', () => {
  assert.equal(serverOrigin('http://127.0.0.1:5173/', { allowLocalHttp: true }), 'http://127.0.0.1:5173');
  assert.equal(serverOrigin('http://localhost:5173/', { allowLocalHttp: true }), 'http://localhost:5173');
  assert.throws(() => serverOrigin('http://127.0.0.1:5173/'));
  assert.throws(() => serverOrigin('http://other.example:5173/', { allowLocalHttp: true }));
});

test('desktop window isolates remote web content and only opens safe external links', () => {
  assert.deepEqual(windowOptions().webPreferences, { contextIsolation: true, sandbox: true, nodeIntegration: false, webSecurity: true, spellcheck: true });
  assert.equal(externalUrl('https://other.example.com', 'https://notes.example.com'), true);
  assert.equal(externalUrl('https://notes.example.com', 'https://notes.example.com'), false);
  assert.equal(allowedNavigation('https://notes.example.com/api/notes', 'https://notes.example.com'), true);
  assert.equal(allowedNavigation('javascript:alert(1)', 'https://notes.example.com'), false);
  assert.equal(externalUrl('file:///etc/passwd', 'https://notes.example.com'), false);
  assert.equal(externalUrl('javascript:alert(1)', 'https://notes.example.com'), false);
});
