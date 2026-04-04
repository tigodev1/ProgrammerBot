const fs = require('node:fs');
const path = require('node:path');

const knowledgeRoot = path.join(__dirname, '..', '..', 'data', 'knowledge');
const issuesDir = path.join(knowledgeRoot, 'issues');
const logsDir = path.join(knowledgeRoot, 'threads');

function ensureDir(dirPath) {
  if (!fs.existsSync(dirPath)) {
    fs.mkdirSync(dirPath, { recursive: true });
  }
}

function sanitizeFileName(value) {
  return String(value || '').replace(/[^a-z0-9_-]/gi, '_').slice(0, 80) || 'entry';
}

function issueKeywords() {
  return [
    'error',
    'issue',
    'bug',
    'broken',
    'doesnt work',
    "doesn't work",
    'not working',
    'crash',
    'failed',
    'failure',
    'problem'
  ];
}

function looksLikeIssue(text) {
  const value = String(text || '').toLowerCase();
  return issueKeywords().some((keyword) => value.includes(keyword));
}

function tokenize(text) {
  return [...new Set(
    String(text || '')
      .toLowerCase()
      .split(/[^a-z0-9]+/g)
      .filter((token) => token.length >= 4)
  )];
}

function appendThreadLog({ threadId, authorId, authorName, content, createdAt }) {
  ensureDir(logsDir);
  const logPath = path.join(logsDir, `${sanitizeFileName(threadId)}.jsonl`);
  const entry = {
    threadId,
    authorId,
    authorName,
    content,
    createdAt
  };
  fs.appendFileSync(logPath, `${JSON.stringify(entry)}\n`);
}

function saveIssueNote({ threadId, guildId, authorId, authorName, content, createdAt }) {
  if (!looksLikeIssue(content)) {
    return null;
  }

  ensureDir(issuesDir);
  const timestamp = Number(createdAt || Date.now());
  const issuePath = path.join(
    issuesDir,
    `${timestamp}-${sanitizeFileName(threadId)}-${sanitizeFileName(authorName)}.md`
  );

  const body = [
    `# Issue Note`,
    ``,
    `- Created At: ${new Date(timestamp).toISOString()}`,
    `- Guild ID: ${guildId}`,
    `- Thread ID: ${threadId}`,
    `- Author ID: ${authorId}`,
    `- Author Name: ${authorName}`,
    ``,
    `## Message`,
    ``,
    content.trim()
  ].join('\n');

  fs.writeFileSync(issuePath, body);
  return issuePath;
}

function searchKnowledge(query, limit = 4) {
  ensureDir(issuesDir);
  const tokens = tokenize(query);
  if (tokens.length === 0) {
    return [];
  }

  const files = fs.readdirSync(issuesDir)
    .filter((file) => file.endsWith('.md'))
    .map((file) => path.join(issuesDir, file));

  const scored = [];

  for (const filePath of files) {
    const body = fs.readFileSync(filePath, 'utf8');
    const haystack = body.toLowerCase();
    let score = 0;

    for (const token of tokens) {
      if (haystack.includes(token)) {
        score += 1;
      }
    }

    if (score > 0) {
      scored.push({ filePath, score, body });
    }
  }

  return scored
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((entry) => ({
      filePath: entry.filePath,
      excerpt: entry.body.slice(0, 1200)
    }));
}

module.exports = {
  appendThreadLog,
  saveIssueNote,
  searchKnowledge
};
