const DEFAULT_API_BASE_URL = 'https://api.github.com';
const DEFAULT_REQUEST_TIMEOUT_MS = 15000;
const DEFAULT_RETRY_COUNT = 3;

function getGithubConfig() {
  const repoOwner = (process.env.GITHUB_REPO_OWNER || '').trim();
  const repoName = (process.env.GITHUB_REPO_NAME || '').trim();
  const repoBranch = (process.env.GITHUB_REPO_BRANCH || 'main').trim() || 'main';
  const token = (process.env.GITHUB_TOKEN || '').trim();
  const authorLogin = (process.env.PR_UPDATE_AUTHOR_LOGIN || repoOwner || '').trim();
  const authorName = (process.env.PR_UPDATE_AUTHOR_NAME || authorLogin || repoOwner || '').trim();
  const pollIntervalMs = Number.parseInt(process.env.PR_UPDATE_POLL_INTERVAL_MS || '300000', 10);
  const maxPrFetch = Number.parseInt(process.env.PR_UPDATE_MAX_PR_FETCH || '15', 10);
  const channelId = (process.env.PR_UPDATE_CHANNEL_ID || '').trim();
  const issueChannelId = (process.env.ISSUE_UPDATE_CHANNEL_ID || channelId || '').trim();
  const commitChannelId = (process.env.COMMIT_UPDATE_CHANNEL_ID || channelId || '').trim();

  return {
    apiBaseUrl: DEFAULT_API_BASE_URL,
    repoOwner,
    repoName,
    repoBranch,
    token,
    authorLogin,
    authorName,
    channelId,
    issueChannelId,
    commitChannelId,
    pollIntervalMs: Number.isFinite(pollIntervalMs) ? Math.max(pollIntervalMs, 10000) : 300000,
    maxPrFetch: Number.isFinite(maxPrFetch) ? Math.min(Math.max(maxPrFetch, 1), 30) : 15
  };
}

function isGithubPrUpdatesEnabled(config = getGithubConfig()) {
  return Boolean(config.repoOwner && config.repoName && config.channelId);
}

async function githubRequest(pathname) {
  const config = getGithubConfig();
  const headers = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'ProgrammerBot',
    ...(config.token ? { Authorization: `Bearer ${config.token}` } : {})
  };

  let lastError;
  for (let attempt = 1; attempt <= DEFAULT_RETRY_COUNT; attempt += 1) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), DEFAULT_REQUEST_TIMEOUT_MS);

    try {
      const response = await fetch(`${config.apiBaseUrl}${pathname}`, {
        headers,
        signal: controller.signal
      });

      if (response.ok) {
        clearTimeout(timeout);
        return response.json();
      }

      const body = await response.text();
      const isRetriable = response.status === 429 || response.status >= 500;
      lastError = new Error(`GitHub request failed (${response.status}) for ${pathname}: ${body}`);

      clearTimeout(timeout);
      if (!isRetriable || attempt === DEFAULT_RETRY_COUNT) {
        throw lastError;
      }
    } catch (error) {
      clearTimeout(timeout);
      const aborted = error?.name === 'AbortError';
      lastError = aborted
        ? new Error(`GitHub request timed out after ${DEFAULT_REQUEST_TIMEOUT_MS}ms for ${pathname}`)
        : error;

      if (attempt === DEFAULT_RETRY_COUNT) {
        throw lastError;
      }
    }

    await new Promise((resolve) => setTimeout(resolve, 300 * attempt));
  }

  throw lastError || new Error(`GitHub request failed for ${pathname}`);
}

async function listRecentPullRequests() {
  const config = getGithubConfig();
  return githubRequest(
    `/repos/${encodeURIComponent(config.repoOwner)}/${encodeURIComponent(config.repoName)}/pulls?state=all&sort=updated&direction=desc&per_page=${config.maxPrFetch}`
  );
}

async function listRecentIssues() {
  const config = getGithubConfig();
  return githubRequest(
    `/repos/${encodeURIComponent(config.repoOwner)}/${encodeURIComponent(config.repoName)}/issues?state=all&sort=updated&direction=desc&per_page=${config.maxPrFetch}`
  );
}

async function listRecentCommits() {
  const config = getGithubConfig();
  return githubRequest(
    `/repos/${encodeURIComponent(config.repoOwner)}/${encodeURIComponent(config.repoName)}/commits?sha=${encodeURIComponent(config.repoBranch)}&per_page=${config.maxPrFetch}`
  );
}

async function getPullRequest(prNumber) {
  const config = getGithubConfig();
  return githubRequest(
    `/repos/${encodeURIComponent(config.repoOwner)}/${encodeURIComponent(config.repoName)}/pulls/${prNumber}`
  );
}

async function getIssue(issueNumber) {
  const config = getGithubConfig();
  return githubRequest(
    `/repos/${encodeURIComponent(config.repoOwner)}/${encodeURIComponent(config.repoName)}/issues/${issueNumber}`
  );
}

async function getCommit(commitSha) {
  const config = getGithubConfig();
  return githubRequest(
    `/repos/${encodeURIComponent(config.repoOwner)}/${encodeURIComponent(config.repoName)}/commits/${encodeURIComponent(commitSha)}`
  );
}

async function listPullRequestFiles(prNumber) {
  const config = getGithubConfig();
  return githubRequest(
    `/repos/${encodeURIComponent(config.repoOwner)}/${encodeURIComponent(config.repoName)}/pulls/${prNumber}/files?per_page=100`
  );
}

module.exports = {
  getCommit,
  getGithubConfig,
  getIssue,
  getPullRequest,
  isGithubPrUpdatesEnabled,
  listRecentCommits,
  listRecentIssues,
  listPullRequestFiles,
  listRecentPullRequests
};
