const assert = require('node:assert/strict');
const { once } = require('node:events');
const test = require('node:test');
const { createApp } = require('../server');

async function start(app, t) {
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  return `http://127.0.0.1:${server.address().port}`;
}

function response(status, value) {
  return { ok: status >= 200 && status < 300, status, json: async () => value };
}

test('GET /api/projects calls the GitHub REST contents API and lists JSON projects', async t => {
  let request;
  const app = createApp({
    token: 'test-token',
    repo: 'example/projects',
    fetchImpl: async (url, options) => {
      request = { url: String(url), options };
      return response(200, [{ name: 'Alpha.json' }, { name: 'notes.txt' }, { name: 'Été.json' }]);
    },
  });
  const origin = await start(app, t);
  const result = await fetch(`${origin}/api/projects`);
  assert.equal(result.status, 200);
  assert.deepEqual(await result.json(), ['Alpha', 'Été']);
  assert.equal(request.url, 'https://api.github.com/repos/example/projects/contents/projects');
  assert.equal(request.options.headers.Authorization, 'Bearer test-token');
  assert.equal(request.options.headers.Accept, 'application/vnd.github+json');
});

test('PUT creates a project through the contents API and encodes the project name', async t => {
  const calls = [];
  const app = createApp({
    token: 'test-token',
    repo: 'example/projects',
    fetchImpl: async (url, options) => {
      calls.push({ url: String(url), options });
      return calls.length === 1 ? response(404, {}) : response(201, { content: { name: 'Mon projet.json' } });
    },
  });
  const origin = await start(app, t);
  const result = await fetch(`${origin}/api/projects/Mon%20projet`, {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Mon projet' }),
  });
  assert.equal(result.status, 200);
  assert.deepEqual(await result.json(), { id: 'Mon projet', status: 'saved' });
  assert.equal(calls.length, 2);
  assert.equal(calls[0].url, 'https://api.github.com/repos/example/projects/contents/projects/Mon%20projet.json');
  assert.equal(calls[1].options.method, 'PUT');
  const payload = JSON.parse(calls[1].options.body);
  assert.equal(Buffer.from(payload.content, 'base64').toString('utf8'), '{\n  "name": "Mon projet"\n}');
});

test('Une erreur réseau est convertie en 502 JSON sans arrêter le serveur', async t => {
  const app = createApp({
    token: 'test-token',
    repo: 'example/projects',
    fetchImpl: async () => { throw new TypeError('fetch failed'); },
  });
  const origin = await start(app, t);
  const broken = await fetch(`${origin}/api/projects`);
  assert.equal(broken.status, 502);
  assert.deepEqual(await broken.json(), { error: 'Backend GitHub indisponible.' });
  const status = await fetch(`${origin}/api/status`);
  assert.equal(status.status, 200);
  assert.deepEqual(await status.json(), { status: 'OK' });
});

test('GET d’un projet absent renvoie un 404 JSON explicite', async t => {
  const app = createApp({
    token: 'test-token',
    repo: 'example/projects',
    fetchImpl: async () => response(404, {}),
  });
  const origin = await start(app, t);
  const result = await fetch(`${origin}/api/projects/inconnu`);
  assert.equal(result.status, 404);
  assert.deepEqual(await result.json(), { error: 'Projet introuvable.' });
});

test('Une configuration GITHUB_REPO invalide est signalée sans requête sortante', async t => {
  let calls = 0;
  const app = createApp({ token: 'test-token', repo: undefined, fetchImpl: async () => { calls++; } });
  const origin = await start(app, t);
  const result = await fetch(`${origin}/api/projects`);
  assert.equal(result.status, 502);
  assert.equal(calls, 0);
});
