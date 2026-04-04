const crypto = require('node:crypto');
const express = require('express');
const { runPrUpdateSync } = require('./prUpdateService');
const { getGithubConfig } = require('./githubService');

let serverStarted = false;

function getWebhookConfig() {
  const enabled = String(process.env.GITHUB_WEBHOOK_ENABLED || 'false').trim().toLowerCase() === 'true';
  const port = Number.parseInt(process.env.GITHUB_WEBHOOK_PORT || '8787', 10);
  const host = (process.env.GITHUB_WEBHOOK_HOST || '0.0.0.0').trim() || '0.0.0.0';
  const path = (process.env.GITHUB_WEBHOOK_PATH || '/github/webhook').trim() || '/github/webhook';
  const secret = (process.env.GITHUB_WEBHOOK_SECRET || '').trim();

  return {
    enabled,
    port: Number.isFinite(port) ? port : 8787,
    host,
    path: path.startsWith('/') ? path : `/${path}`,
    secret
  };
}

function safeCompare(a, b) {
  const left = Buffer.from(String(a || ''), 'utf8');
  const right = Buffer.from(String(b || ''), 'utf8');
  if (left.length !== right.length) {
    return false;
  }
  return crypto.timingSafeEqual(left, right);
}

function verifySignature(secret, rawBody, signature) {
  if (!secret) {
    return false;
  }

  const digest = `sha256=${crypto.createHmac('sha256', secret).update(rawBody).digest('hex')}`;
  return safeCompare(digest, signature);
}

function shouldTriggerSync(eventName) {
  return ['push', 'pull_request', 'issues'].includes(eventName);
}

async function triggerSync(client, reason) {
  try {
    const mode = {
      push: { runPR: false, runIssues: false, runCommits: true },
      pull_request: { runPR: true, runIssues: false, runCommits: false },
      issues: { runPR: false, runIssues: true, runCommits: false }
    }[reason] || { runPR: true, runIssues: true, runCommits: true };

    await runPrUpdateSync(client, {
      seedOnly: false,
      latestOnly: true,
      ...mode
    });
    console.log(`Webhook sync completed for event: ${reason}`);
  } catch (error) {
    console.error(`Webhook sync failed for event ${reason}:`, error);
  }
}

function startGithubWebhookServer(client) {
  if (serverStarted) {
    return;
  }

  const webhook = getWebhookConfig();
  if (!webhook.enabled) {
    console.log('GitHub webhook server disabled. Set GITHUB_WEBHOOK_ENABLED=true to enable.');
    return;
  }

  if (!webhook.secret) {
    console.error('GitHub webhook server not started: GITHUB_WEBHOOK_SECRET is missing.');
    return;
  }

  const github = getGithubConfig();
  const app = express();
  app.use(express.raw({ type: 'application/json', limit: '1mb' }));

  app.post(webhook.path, (req, res) => {
    const signature = req.get('x-hub-signature-256') || '';
    if (!verifySignature(webhook.secret, req.body, signature)) {
      console.warn('GitHub webhook rejected: invalid signature');
      return res.status(401).send('invalid signature');
    }

    const eventName = req.get('x-github-event') || 'unknown';
    let payload;

    try {
      payload = JSON.parse(req.body.toString('utf8'));
    } catch {
      return res.status(400).send('invalid payload');
    }

    if (eventName === 'ping') {
      return res.status(200).send('pong');
    }

    if (payload.repository?.full_name) {
      const expectedFullName = `${github.repoOwner}/${github.repoName}`;
      if (payload.repository.full_name !== expectedFullName) {
        console.log(`GitHub webhook ignored: repository ${payload.repository.full_name}`);
        return res.status(202).send('ignored repository');
      }
    }

    if (!shouldTriggerSync(eventName)) {
      console.log(`GitHub webhook ignored event: ${eventName}`);
      return res.status(202).send('ignored event');
    }

    console.log(`GitHub webhook accepted event: ${eventName}`);

    // Respond fast, then sync in background so GitHub doesn't time out.
    setImmediate(() => {
      triggerSync(client, eventName).catch(() => {});
    });

    return res.status(202).send('accepted');
  });

  app.get('/healthz', (_, res) => {
    res.status(200).json({
      ok: true,
      service: 'github-webhook',
      path: webhook.path
    });
  });

  const server = app.listen(webhook.port, webhook.host, () => {
    serverStarted = true;
    console.log(`GitHub webhook server listening on ${webhook.host}:${webhook.port}${webhook.path}`);
  });

  server.on('error', (error) => {
    serverStarted = false;
    console.error(`GitHub webhook server failed to bind ${webhook.host}:${webhook.port}:`, error.message);
  });
}

module.exports = {
  startGithubWebhookServer
};
