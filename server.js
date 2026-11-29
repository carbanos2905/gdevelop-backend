const express = require('express');
const cors = require('cors');

function encodeContentPath(path) {
  return path.split('/').map(segment => encodeURIComponent(segment)).join('/');
}

function createApp({ fetchImpl = global.fetch, token = process.env.GITHUB_TOKEN, repo = process.env.GITHUB_REPO } = {}) {
  const app = express();
  app.use(cors());
  app.use(express.json({ limit: '50mb' }));

  const githubHeaders = () => {
    if (!token) throw new Error('GITHUB_TOKEN is not configured');
    return {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'GDevelop-Render-Sync',
    };
  };

  const contentsUrl = path => {
    if (!repo || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo)) {
      throw new Error('GITHUB_REPO must be set as owner/repository');
    }
    return `https://api.github.com/repos/${repo}/contents/${encodeContentPath(path)}`;
  };

  const asyncRoute = handler => (req, res, next) => {
    Promise.resolve(handler(req, res, next)).catch(next);
  };

  const getProjectPath = id => {
    if (!id || id === '.' || id === '..' || id.includes('/') || id.includes('\\') || id.includes('\0')) {
      const error = new Error('Invalid project id');
      error.status = 400;
      throw error;
    }
    return `projects/${id}.json`;
  };

  const requireSuccessful = async response => {
    if (!response.ok) {
      const error = new Error(`GitHub API returned ${response.status}`);
      error.status = response.status === 404 ? 404 : 502;
      throw error;
    }
    return response;
  };

  app.get('/api/status', (_req, res) => res.json({ status: 'OK' }));

  app.get('/api/projects', asyncRoute(async (_req, res) => {
    const response = await requireSuccessful(await fetchImpl(contentsUrl('projects'), { headers: githubHeaders() }));
    const files = await response.json();
    const projects = Array.isArray(files)
      ? files.filter(file => typeof file.name === 'string' && file.name.endsWith('.json'))
        .map(file => file.name.slice(0, -5))
      : [];
    res.json(projects);
  }));

  app.put('/api/projects/:id', asyncRoute(async (req, res) => {
    const path = getProjectPath(req.params.id);
    const url = contentsUrl(path);
    const headers = githubHeaders();
    const check = await fetchImpl(url, { headers });
    let sha;
    if (check.ok) {
      const existing = await check.json();
      sha = existing.sha;
    } else if (check.status !== 404) {
      await requireSuccessful(check);
    }

    const content = Buffer.from(JSON.stringify(req.body, null, 2)).toString('base64');
    const save = await requireSuccessful(await fetchImpl(url, {
      method: 'PUT',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: `Sauvegarde de ${req.params.id}`, content, ...(sha ? { sha } : {}) }),
    }));
    await save.json();
    res.json({ id: req.params.id, status: 'saved' });
  }));

  app.get('/api/projects/:id', asyncRoute(async (req, res) => {
    const path = getProjectPath(req.params.id);
    const response = await requireSuccessful(await fetchImpl(contentsUrl(path), { headers: githubHeaders() }));
    const file = await response.json();
    const jsonContent = Buffer.from(file.content, 'base64').toString('utf-8');
    res.json(JSON.parse(jsonContent));
  }));

  app.use((error, _req, res, _next) => {
    console.error('Backend GitHub:', error?.message || error);
    if (res.headersSent) return;
    const status = Number.isInteger(error?.status) ? error.status : 502;
    const message = status === 400
      ? 'Identifiant de projet invalide.'
      : status === 404
        ? 'Projet introuvable.'
        : 'Backend GitHub indisponible.';
    res.status(status).json({ error: message });
  });

  return app;
}

if (require.main === module) {
  const app = createApp();
  app.listen(process.env.PORT || 3000, () => console.log('Relais GitHub actif'));
}

module.exports = { createApp, encodeContentPath };
