const fs = require('node:fs/promises');
const path = require('node:path');

const { AttachmentBuilder, MessageFlags } = require('discord.js');
const sharp = require('sharp');

const {
  getTrackedCommitUpdate,
  getTrackedIssueUpdate,
  getTrackedPrUpdate,
  hasTrackedCommitBaseline,
  hasTrackedIssueBaseline,
  hasTrackedPrBaseline,
  markCommitUpdateAnnounced,
  markIssueUpdateAnnounced,
  markPrUpdateAnnounced,
  seedTrackedCommitUpdate,
  seedTrackedIssueUpdate,
  seedTrackedPrUpdate
} = require('./databaseService');
const {
  getCommit,
  getGithubConfig,
  getIssue,
  getPullRequest,
  isGithubPrUpdatesEnabled,
  listRecentCommits,
  listRecentIssues,
  listPullRequestFiles,
  listRecentPullRequests
} = require('./githubService');
const { generatePollinationsImage, generatePollinationsReply } = require('./pollinationsService');

const GENERATED_DIR = path.join(__dirname, '..', '..', 'data', 'generated', 'pr-updates');
const TEMPLATE_PATH = path.join(__dirname, '..', '..', 'Templates', 'ByteronHimself.png');
const CANVAS_SIZE = 1024;

let prUpdateTimer = null;
let isRunning = false;

function truncate(value, maxLength) {
  const text = String(value || '').trim();
  if (text.length <= maxLength) {
    return text;
  }
  return `${text.slice(0, Math.max(0, maxLength - 3)).trim()}...`;
}

function hashString(value) {
  const input = String(value || '');
  let hash = 0;
  for (let index = 0; index < input.length; index += 1) {
    hash = ((hash << 5) - hash) + input.charCodeAt(index);
    hash |= 0;
  }
  return Math.abs(hash);
}

function pickSceneDirectives(analysis) {
  const text = [
    analysis?.headline || '',
    analysis?.summary || '',
    ...(Array.isArray(analysis?.bullets) ? analysis.bullets : []),
    analysis?.imagePrompt || ''
  ].join(' ').toLowerCase();

  const sceneRules = [
    {
      keywords: ['gpu', 'runpod', 'cuda', 'compute', 'inference', 'vram', 'infrastructure', 'infra'],
      scene: 'retro pixel datacenter with rack rows, glowing status panels, and cable runs',
      action: 'Byteron is installing a fresh GPU blade, checking live thermals, and updating a node map display',
      props: 'server racks, GPU cards, node dashboard, uptime chart',
      accent: '#00ff88'
    },
    {
      keywords: ['api', 'latency', 'health', 'monitor', 'monitoring', 'status', 'metrics', 'dashboard'],
      scene: 'cozy control room with wall dashboards and alert monitors',
      action: 'Byteron is tuning alert thresholds and confirming all green service checks',
      props: 'latency graph, status board, incident notes',
      accent: '#00ff88'
    },
    {
      keywords: ['database', 'mysql', 'schema', 'migration', 'query', 'index'],
      scene: 'retro archive vault with terminal stations and database charts',
      action: 'Byteron is reorganizing tables and validating indexed query plans',
      props: 'table diagrams, index cards, SQL terminal',
      accent: '#ffb347'
    },
    {
      keywords: ['auth', 'token', 'security', 'permission', 'role', 'secret', 'key'],
      scene: 'pixel security ops room with lock panels and access matrix monitors',
      action: 'Byteron is rotating keys and validating permission gates',
      props: 'access matrix, key vault, audit log feed',
      accent: '#ffb347'
    },
    {
      keywords: ['webhook', 'event', 'github', 'push', 'commit', 'pr', 'issue'],
      scene: 'retro message relay room with webhook pipes and event lamps',
      action: 'Byteron is routing event packets from GitHub into delivery channels',
      props: 'event queue, webhook console, delivery log ticker',
      accent: '#00ff88'
    },
    {
      keywords: ['ui', 'frontend', 'css', 'layout', 'design', 'ux', 'page', 'html'],
      scene: 'cozy pixel design studio with wireframes and color boards',
      action: 'Byteron is arranging UI components and testing responsive breakpoints',
      props: 'wireframe board, style guide swatches, preview monitor',
      accent: '#c7a6ff'
    }
  ];

  let bestRule = null;
  let bestScore = 0;
  for (const rule of sceneRules) {
    let score = 0;
    for (const keyword of rule.keywords) {
      if (text.includes(keyword)) {
        score += 1;
      }
    }
    if (score > bestScore) {
      bestScore = score;
      bestRule = rule;
    }
  }

  if (bestRule) {
    return bestRule;
  }

  return {
    scene: 'cozy pixel dev workshop with varied props based on update context',
    action: 'Byteron is actively implementing and validating the latest update',
    props: 'task board, terminal output, release notes',
    accent: '#00ff88'
  };
}

function pickBulletEmoji(text, fallback = '✨') {
  const value = String(text || '').toLowerCase();
  const rules = [
    { emoji: '🖥️', keywords: ['gpu', 'server', 'infra', 'runpod', 'compute', 'node'] },
    { emoji: '📊', keywords: ['monitor', 'metric', 'health', 'status', 'dashboard', 'latency'] },
    { emoji: '🔐', keywords: ['auth', 'token', 'permission', 'key', 'secret', 'security'] },
    { emoji: '🐛', keywords: ['bug', 'fix', 'error', 'crash', 'issue'] },
    { emoji: '⚡', keywords: ['performance', 'fast', 'optimize', 'speed'] },
    { emoji: '🧪', keywords: ['test', 'ci', 'workflow', 'validate'] },
    { emoji: '🎨', keywords: ['ui', 'design', 'style', 'layout', 'theme'] },
    { emoji: '📦', keywords: ['deploy', 'release', 'package', 'build'] },
    { emoji: '🧩', keywords: ['feature', 'add', 'update', 'support', 'integration'] }
  ];

  for (const rule of rules) {
    if (rule.keywords.some((keyword) => value.includes(keyword))) {
      return rule.emoji;
    }
  }

  return fallback;
}

function summarizeFiles(files) {
  return files.slice(0, 12).map((file) => ({
    filename: file.filename,
    status: file.status,
    additions: file.additions,
    deletions: file.deletions,
    changes: file.changes,
    patch: truncate(file.patch || '', 900)
  }));
}

function parseJsonResponse(text) {
  const raw = String(text || '').trim();
  if (!raw) {
    throw new Error('AI returned an empty PR analysis payload.');
  }

  const fenced = raw.match(/```json\s*([\s\S]+?)```/i);
  const candidate = fenced ? fenced[1].trim() : raw;
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) {
    throw new Error(`AI PR analysis did not contain JSON: ${raw}`);
  }

  return JSON.parse(candidate.slice(start, end + 1));
}

async function analyzePullRequest(pr, files, config) {
  const prompt = [
    'You write polished Discord PR update copy for a coding bot.',
    'Return JSON only. No markdown fences.',
    'Schema:',
    '{"headline":"string","summary":"string","bullets":["string"],"imagePrompt":"string"}',
    'Requirements:',
    '- headline max 110 chars.',
    '- summary max 280 chars.',
    '- bullets must be 2 or 3 concise bullet points.',
    '- imagePrompt must describe a Cozy Pixel 8-bit/16-bit retro scene specifically tied to the actual code changes.',
    '- imagePrompt must include Byteron (small blue helper robot mascot) actively doing the update task, not standing idle.',
    '- imagePrompt must vary environment and camera framing based on the update context so images do not look repetitive.',
    '- imagePrompt must avoid reusing the same desk room scene unless the update explicitly requires it.',
    '- imagePrompt should mention warm colors, cozy lighting, software-dev vibes, and one concrete prop tied to changed files.',
    '- Do not mention Discord, JSON, or instructions in the output.',
    '',
    `Repository: ${config.repoOwner}/${config.repoName}`,
    `PR #${pr.number}: ${pr.title}`,
    `State: ${pr.state}`,
    `Author login: ${pr.user?.login || 'unknown'}`,
    `PR body:\n${truncate(pr.body || '', 3000) || '(empty)'}`,
    `Changed files JSON:\n${JSON.stringify(summarizeFiles(files), null, 2)}`
  ].join('\n');

  const response = await generatePollinationsReply([
    {
      role: 'system',
      content: 'You are a precise engineering release writer. Output valid JSON only.'
    },
    {
      role: 'user',
      content: prompt
    }
  ]);

  const parsed = parseJsonResponse(response);
  const bullets = Array.isArray(parsed.bullets)
    ? parsed.bullets.map((item) => truncate(item, 140)).filter(Boolean).slice(0, 3)
    : [];

  return {
    headline: truncate(parsed.headline || `PR #${pr.number} update`, 110),
    summary: truncate(parsed.summary || pr.title, 280),
    bullets: bullets.length > 0 ? bullets : [truncate(pr.title, 140)],
    imagePrompt: truncate(parsed.imagePrompt || `Cozy pixel art coding workspace themed around PR #${pr.number}`, 700)
  };
}

async function analyzeIssue(issue, config) {
  const prompt = [
    'You write polished Discord issue update copy for a coding bot.',
    'Return JSON only. No markdown fences.',
    'Schema:',
    '{"headline":"string","summary":"string","bullets":["string"],"imagePrompt":"string"}',
    'Requirements:',
    '- headline max 110 chars.',
    '- summary max 280 chars.',
    '- bullets must be 2 or 3 concise bullet points.',
    '- imagePrompt must describe a Cozy Pixel 8-bit/16-bit retro scene specifically tied to the issue details.',
    '- imagePrompt must include Byteron (small blue helper robot mascot) actively debugging or planning a fix.',
    '- imagePrompt must vary environment and camera framing so each issue update scene is distinct.',
    '- imagePrompt must avoid repeating the same static office setup.',
    '- imagePrompt should feel like debugging or feature-planning with warm colors, cozy lighting, and specific issue-related props.',
    '',
    `Repository: ${config.repoOwner}/${config.repoName}`,
    `Issue #${issue.number}: ${issue.title}`,
    `State: ${issue.state}`,
    `Author login: ${issue.user?.login || 'unknown'}`,
    `Labels: ${(issue.labels || []).map((label) => typeof label === 'string' ? label : label.name).filter(Boolean).join(', ') || '(none)'}`,
    `Issue body:\n${truncate(issue.body || '', 3000) || '(empty)'}`
  ].join('\n');

  const response = await generatePollinationsReply([
    {
      role: 'system',
      content: 'You are a precise engineering release writer. Output valid JSON only.'
    },
    {
      role: 'user',
      content: prompt
    }
  ]);

  const parsed = parseJsonResponse(response);
  const bullets = Array.isArray(parsed.bullets)
    ? parsed.bullets.map((item) => truncate(item, 140)).filter(Boolean).slice(0, 3)
    : [];

  return {
    headline: truncate(parsed.headline || `Issue #${issue.number} update`, 110),
    summary: truncate(parsed.summary || issue.title, 280),
    bullets: bullets.length > 0 ? bullets : [truncate(issue.title, 140)],
    imagePrompt: truncate(parsed.imagePrompt || `Cozy pixel art debugging scene themed around issue #${issue.number}`, 700)
  };
}

async function analyzeCommit(commit, config) {
  const changedFiles = Array.isArray(commit.files) ? summarizeFiles(commit.files) : [];
  const prompt = [
    'You write polished Discord commit update copy for a coding bot.',
    'Return JSON only. No markdown fences.',
    'Schema:',
    '{"headline":"string","summary":"string","bullets":["string"],"imagePrompt":"string"}',
    'Requirements:',
    '- headline max 110 chars.',
    '- summary max 280 chars.',
    '- bullets must be 2 or 3 concise bullet points.',
    '- imagePrompt must describe a Cozy Pixel 8-bit/16-bit retro scene specifically tied to the commit message and changed files.',
    '- imagePrompt must include Byteron (small blue helper robot mascot) actively shipping, fixing, or reviewing code.',
    '- imagePrompt must vary environment and camera framing so consecutive commit updates are visually different.',
    '- imagePrompt must avoid defaulting to the same room and camera angle each time.',
    '- imagePrompt should feel like software shipping with warm colors, cozy lighting, and concrete props tied to commit content.',
    '',
    `Repository: ${config.repoOwner}/${config.repoName}`,
    `Branch: ${config.repoBranch}`,
    `Commit SHA: ${commit.sha}`,
    `Commit message: ${commit.commit?.message || '(empty)'}`,
    `Author login: ${commit.author?.login || commit.commit?.author?.name || 'unknown'}`,
    `Changed files JSON:\n${JSON.stringify(changedFiles, null, 2)}`
  ].join('\n');

  const response = await generatePollinationsReply([
    {
      role: 'system',
      content: 'You are a precise engineering release writer. Output valid JSON only.'
    },
    {
      role: 'user',
      content: prompt
    }
  ]);

  const parsed = parseJsonResponse(response);
  const bullets = Array.isArray(parsed.bullets)
    ? parsed.bullets.map((item) => truncate(item, 140)).filter(Boolean).slice(0, 3)
    : [];
  const commitTitle = String(commit.commit?.message || 'Commit update').split('\n')[0];

  return {
    headline: truncate(parsed.headline || truncate(commitTitle, 110), 110),
    summary: truncate(parsed.summary || commitTitle, 280),
    bullets: bullets.length > 0 ? bullets : [truncate(commitTitle, 140)],
    imagePrompt: truncate(parsed.imagePrompt || `Cozy pixel art coding scene themed around commit ${commit.sha.slice(0, 7)}`, 700)
  };
}

function escapeSvg(text) {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

async function createFallbackBackground(pr, analysis) {
  const title = escapeSvg(truncate(analysis.headline || pr.title, 48));
  const subtitle = escapeSvg(`PR #${pr.number}  ${pr.state.toUpperCase()}`);
  const summary = escapeSvg(truncate(analysis.summary, 140));
  const svg = `
    <svg width="1024" height="1024" viewBox="0 0 1024 1024" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#2b1d3b" />
          <stop offset="48%" stop-color="#5f4b8b" />
          <stop offset="100%" stop-color="#f2bb7c" />
        </linearGradient>
      </defs>
      <rect width="1024" height="1024" fill="url(#bg)" />
      <circle cx="770" cy="210" r="120" fill="#ffe0ad" opacity="0.45" />
      <rect x="96" y="132" width="598" height="412" rx="24" fill="#3b2b54" opacity="0.9" />
      <rect x="132" y="176" width="526" height="32" rx="8" fill="#7fe6cf" opacity="0.9" />
      <rect x="132" y="240" width="460" height="20" rx="8" fill="#f8e8c4" opacity="0.9" />
      <rect x="132" y="280" width="370" height="20" rx="8" fill="#f8e8c4" opacity="0.7" />
      <rect x="132" y="348" width="256" height="112" rx="16" fill="#20162d" opacity="0.92" />
      <rect x="420" y="348" width="170" height="112" rx="16" fill="#20162d" opacity="0.92" />
      <text x="120" y="624" font-family="monospace" font-size="54" font-weight="700" fill="#fff7dc">${title}</text>
      <text x="120" y="692" font-family="monospace" font-size="28" font-weight="600" fill="#7fe6cf">${subtitle}</text>
      <foreignObject x="120" y="730" width="640" height="180">
        <div xmlns="http://www.w3.org/1999/xhtml" style="font-family: monospace; color: #fff7dc; font-size: 24px; line-height: 1.4;">${summary}</div>
      </foreignObject>
    </svg>
  `;

  return sharp(Buffer.from(svg)).png().toBuffer();
}

async function buildPrUpdateImage(pr, analysis) {
  let backgroundBuffer;
  const variantSeed = hashString(`${pr.number}:${analysis.headline}:${analysis.summary}`);
  const sceneDirectives = pickSceneDirectives(analysis);
  const imageSeed = String(hashString(`${pr.number}:${analysis.headline}:${analysis.summary}:${analysis.imagePrompt}`));
  const sceneVariants = [
    'rainy neon alley coding kiosk',
    'cozy workshop bench with soldering tools',
    'retro arcade backroom dev station',
    'rooftop night coding nook',
    'sunrise cafe corner with laptop stickers',
    'pixel library table with debug notes'
  ];
  const sceneVariant = sceneVariants[variantSeed % sceneVariants.length];
  const imagePrompt = [
    `Cozy pixel art scene of ${sceneDirectives.scene}.`,
    `Byteron mascot is ${sceneDirectives.action}.`,
    `Tech element visible: ${sceneDirectives.props}.`,
    `Accent color: ${sceneDirectives.accent} for key scene highlights.`,
    `Update context: ${analysis.headline}. ${analysis.summary}.`,
    `Additional variation: ${sceneVariant}.`,
    '8-bit chunky sprites, Stardew Valley aesthetic, soft pastel gradients.',
    'Late-night coding vibe, warm monitor glow, lo-fi atmosphere.',
    'Deep charcoal #1a1a2e base tones, cream-tinted whites (#f5f5dc), no harsh white.',
    'Byteron must be part of the scene composition (not sticker-like, not pasted overlay), visible around 15-20% of frame.',
    'Include at least one terminal or IDE window in-scene.'
  ].join(' ');

  try {
    backgroundBuffer = await generatePollinationsImage(imagePrompt, {
      width: 1024,
      height: 1024,
      seed: imageSeed
    });
  } catch (error) {
    console.error(`Falling back to local PR art for PR #${pr.number}:`, error.message);
    backgroundBuffer = await createFallbackBackground(pr, analysis);
  }

  const composites = [
    {
      input: Buffer.from(
        `<svg width="${CANVAS_SIZE}" height="${CANVAS_SIZE}" xmlns="http://www.w3.org/2000/svg">
          <rect width="${CANVAS_SIZE}" height="${CANVAS_SIZE}" fill="none"/>
          <rect x="0" y="0" width="${CANVAS_SIZE}" height="${CANVAS_SIZE}" fill="url(#shadow)"/>
          <defs>
            <linearGradient id="shadow" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stop-color="rgba(17,11,24,0.03)"/>
              <stop offset="100%" stop-color="rgba(17,11,24,0.24)"/>
            </linearGradient>
          </defs>
        </svg>`
      ),
      blend: 'multiply'
    }
  ];

  // Guaranteed mascot visibility: softly blend Byteron into the generated scene.
  const mascotSeed = hashString(`${analysis.headline}:${analysis.summary}:${pr.number}`);
  const mascotScale = 0.17 + ((mascotSeed % 4) * 0.01); // 17-20%
  const mascotWidth = Math.max(170, Math.floor(CANVAS_SIZE * mascotScale));
  const mascotX = Math.min(CANVAS_SIZE - mascotWidth - 38, 650 + (mascotSeed % 70));
  const mascotY = Math.min(CANVAS_SIZE - mascotWidth - 30, 690 + ((mascotSeed >> 2) % 60));

  let mascotBuffer = null;
  try {
    mascotBuffer = await sharp(TEMPLATE_PATH)
      .resize(mascotWidth, mascotWidth, { fit: 'inside' })
      .modulate({ brightness: 0.98, saturation: 0.96 })
      .png()
      .toBuffer();
  } catch (error) {
    console.error('Unable to load Byteron template:', error.message);
  }

  if (mascotBuffer) {
    composites.push({
      input: Buffer.from(
        `<svg width="${CANVAS_SIZE}" height="${CANVAS_SIZE}" xmlns="http://www.w3.org/2000/svg">
          <ellipse cx="${mascotX + Math.floor(mascotWidth * 0.5)}" cy="${mascotY + Math.floor(mascotWidth * 0.9)}" rx="${Math.floor(mascotWidth * 0.32)}" ry="${Math.floor(mascotWidth * 0.12)}" fill="rgba(0,0,0,0.18)" />
        </svg>`
      ),
      blend: 'multiply'
    });
    composites.push({
      input: mascotBuffer,
      left: mascotX,
      top: mascotY,
      blend: 'soft-light'
    });
    composites.push({
      input: mascotBuffer,
      left: mascotX,
      top: mascotY,
      blend: 'over'
    });
  }

  const pixelBackground = await sharp(backgroundBuffer)
    .resize(512, 512, { fit: 'cover' })
    .resize(CANVAS_SIZE, CANVAS_SIZE, { fit: 'cover', kernel: sharp.kernel.nearest })
    .toBuffer();

  const finalBuffer = await sharp(pixelBackground)
    .composite(composites)
    .png()
    .toBuffer();

  await fs.mkdir(GENERATED_DIR, { recursive: true });
  const filename = `pr-${pr.number}-${Date.now()}.png`;
  const outputPath = path.join(GENERATED_DIR, filename);
  await fs.writeFile(outputPath, finalBuffer);

  return {
    buffer: finalBuffer,
    filename,
    path: outputPath
  };
}

async function buildIssueUpdateImage(issue, analysis) {
  return buildPrUpdateImage(
    {
      number: issue.number,
      title: issue.title,
      state: issue.state
    },
    analysis
  );
}

async function buildCommitUpdateImage(commit, analysis) {
  return buildPrUpdateImage(
    {
      number: commit.sha.slice(0, 7),
      title: String(commit.commit?.message || 'Commit update').split('\n')[0],
      state: 'commit'
    },
    analysis
  );
}

function buildAnnouncementContent(pr, analysis, config) {
  const authorLogin = config.authorLogin || config.repoOwner;
  const authorName = config.authorName || authorLogin;
  const bullets = analysis.bullets.map((item) => `- ${pickBulletEmoji(item, '✨')} ${item}`).join('\n');
  const updatedAt = pr.updated_at ? new Date(pr.updated_at).toUTCString() : 'now';

  return [
    `# ${analysis.headline}`,
    bullets,
    `PR [#${pr.number}](${pr.html_url}) | By [${authorName}](https://github.com/${authorLogin}) | ${updatedAt}`
  ].filter(Boolean).join('\n\n');
}

function buildIssueAnnouncementContent(issue, analysis, config) {
  const authorLogin = config.authorLogin || config.repoOwner;
  const authorName = config.authorName || authorLogin;
  const bullets = analysis.bullets.map((item) => `- ${pickBulletEmoji(item, '🛠️')} ${item}`).join('\n');
  const updatedAt = issue.updated_at ? new Date(issue.updated_at).toUTCString() : 'now';

  return [
    `# ${analysis.headline}`,
    bullets,
    `Issue [#${issue.number}](${issue.html_url}) | By [${authorName}](https://github.com/${authorLogin}) | ${updatedAt}`
  ].filter(Boolean).join('\n\n');
}

function buildCommitAnnouncementContent(commit, analysis, config) {
  const authorLogin = config.authorLogin || config.repoOwner;
  const authorName = config.authorName || authorLogin;
  const bullets = analysis.bullets.map((item) => `- ${pickBulletEmoji(item, '🧩')} ${item}`).join('\n');
  const committedAt = commit.commit?.author?.date ? new Date(commit.commit.author.date).toUTCString() : 'now';

  return [
    `# ${analysis.headline}`,
    bullets,
    `Commit [\`${commit.sha.slice(0, 7)}\`](${commit.html_url}) | By [${authorName}](https://github.com/${authorLogin}) | 🌿 ${config.repoBranch} | ${committedAt}`
  ].filter(Boolean).join('\n\n');
}

async function announcePullRequestUpdate(client, pr, config) {
  const channel = await client.channels.fetch(config.channelId).catch(() => null);
  if (!channel?.isTextBased()) {
    throw new Error(`PR update channel ${config.channelId} is missing or not text-based.`);
  }

  const [freshPr, files] = await Promise.all([
    getPullRequest(pr.number),
    listPullRequestFiles(pr.number)
  ]);
  const analysis = await analyzePullRequest(freshPr, files, config);
  const image = await buildPrUpdateImage(freshPr, analysis);
  const content = buildAnnouncementContent(freshPr, analysis, config);

  const sentMessage = await channel.send({
    content,
    flags: MessageFlags.SuppressEmbeds,
    files: [new AttachmentBuilder(image.buffer, { name: image.filename })]
  });

  await markPrUpdateAnnounced({
    repoOwner: config.repoOwner,
    repoName: config.repoName,
    prNumber: freshPr.number,
    prTitle: freshPr.title,
    prUrl: freshPr.html_url,
    authorLogin: freshPr.user?.login || null,
    state: freshPr.state,
    updatedAtIso: freshPr.updated_at,
    discordMessageId: sentMessage.id,
    summaryJson: analysis,
    imagePrompt: analysis.imagePrompt
  });
}

async function announceIssueUpdate(client, issue, config) {
  const channel = await client.channels.fetch(config.issueChannelId || config.channelId).catch(() => null);
  if (!channel?.isTextBased()) {
    throw new Error(`Issue update channel ${config.issueChannelId || config.channelId} is missing or not text-based.`);
  }

  const freshIssue = await getIssue(issue.number);
  const analysis = await analyzeIssue(freshIssue, config);
  const image = await buildIssueUpdateImage(freshIssue, analysis);
  const content = buildIssueAnnouncementContent(freshIssue, analysis, config);

  const sentMessage = await channel.send({
    content,
    flags: MessageFlags.SuppressEmbeds,
    files: [new AttachmentBuilder(image.buffer, { name: image.filename })]
  });

  await markIssueUpdateAnnounced({
    repoOwner: config.repoOwner,
    repoName: config.repoName,
    issueNumber: freshIssue.number,
    issueTitle: freshIssue.title,
    issueUrl: freshIssue.html_url,
    authorLogin: freshIssue.user?.login || null,
    state: freshIssue.state,
    updatedAtIso: freshIssue.updated_at,
    discordMessageId: sentMessage.id,
    summaryJson: analysis,
    imagePrompt: analysis.imagePrompt
  });
}

async function announceCommitUpdate(client, commit, config) {
  const channel = await client.channels.fetch(config.commitChannelId || config.channelId).catch(() => null);
  if (!channel?.isTextBased()) {
    throw new Error(`Commit update channel ${config.commitChannelId || config.channelId} is missing or not text-based.`);
  }

  const freshCommit = await getCommit(commit.sha);
  const analysis = await analyzeCommit(freshCommit, config);
  const image = await buildCommitUpdateImage(freshCommit, analysis);
  const content = buildCommitAnnouncementContent(freshCommit, analysis, config);

  const sentMessage = await channel.send({
    content,
    flags: MessageFlags.SuppressEmbeds,
    files: [new AttachmentBuilder(image.buffer, { name: image.filename })]
  });

  await markCommitUpdateAnnounced({
    repoOwner: config.repoOwner,
    repoName: config.repoName,
    commitSha: freshCommit.sha,
    commitTitle: String(freshCommit.commit?.message || 'Commit update').split('\n')[0],
    commitUrl: freshCommit.html_url,
    authorLogin: freshCommit.author?.login || freshCommit.commit?.author?.name || null,
    branchName: config.repoBranch,
    committedAtIso: freshCommit.commit?.author?.date || new Date().toISOString(),
    discordMessageId: sentMessage.id,
    summaryJson: analysis,
    imagePrompt: analysis.imagePrompt
  });
}

async function syncPrUpdates(client, options = {}) {
  const config = getGithubConfig();
  if (!isGithubPrUpdatesEnabled(config)) {
    return;
  }

  const currentPrs = await listRecentPullRequests();
  if (!Array.isArray(currentPrs) || currentPrs.length === 0) {
    return;
  }

  const hasBaseline = await hasTrackedPrBaseline(config.repoOwner, config.repoName);
  const seedOnly = options.seedOnly ?? !hasBaseline;
  const prs = options.latestOnly ? currentPrs.slice(0, 1) : [...currentPrs].reverse();

  for (const pr of prs) {
    const tracked = await getTrackedPrUpdate(config.repoOwner, config.repoName, pr.number);
    if (!tracked && seedOnly) {
      await seedTrackedPrUpdate({
        repoOwner: config.repoOwner,
        repoName: config.repoName,
        prNumber: pr.number,
        prTitle: pr.title,
        prUrl: pr.html_url,
        authorLogin: pr.user?.login || null,
        state: pr.state,
        updatedAtIso: pr.updated_at
      });
      continue;
    }

    if (!tracked) {
      await announcePullRequestUpdate(client, pr, config);
      continue;
    }

    if (tracked.updatedAtIso === pr.updated_at && tracked.state === pr.state && tracked.prTitle === pr.title) {
      continue;
    }

    await announcePullRequestUpdate(client, pr, config);
  }
}

async function syncIssueUpdates(client, options = {}) {
  const config = getGithubConfig();
  if (!isGithubPrUpdatesEnabled(config)) {
    return;
  }

  const currentIssues = await listRecentIssues();
  const filteredIssues = Array.isArray(currentIssues)
    ? currentIssues.filter((issue) => !issue.pull_request)
    : [];

  if (filteredIssues.length === 0) {
    return;
  }

  const hasBaseline = await hasTrackedIssueBaseline(config.repoOwner, config.repoName);
  const seedOnly = options.seedOnly ?? !hasBaseline;
  const issues = options.latestOnly ? filteredIssues.slice(0, 1) : [...filteredIssues].reverse();

  for (const issue of issues) {
    const tracked = await getTrackedIssueUpdate(config.repoOwner, config.repoName, issue.number);
    if (!tracked && seedOnly) {
      await seedTrackedIssueUpdate({
        repoOwner: config.repoOwner,
        repoName: config.repoName,
        issueNumber: issue.number,
        issueTitle: issue.title,
        issueUrl: issue.html_url,
        authorLogin: issue.user?.login || null,
        state: issue.state,
        updatedAtIso: issue.updated_at
      });
      continue;
    }

    if (!tracked) {
      await announceIssueUpdate(client, issue, config);
      continue;
    }

    if (tracked.updatedAtIso === issue.updated_at && tracked.state === issue.state && tracked.issueTitle === issue.title) {
      continue;
    }

    await announceIssueUpdate(client, issue, config);
  }
}

async function syncCommitUpdates(client, options = {}) {
  const config = getGithubConfig();
  if (!isGithubPrUpdatesEnabled(config)) {
    return;
  }

  const currentCommits = await listRecentCommits();
  if (!Array.isArray(currentCommits) || currentCommits.length === 0) {
    return;
  }

  const hasBaseline = await hasTrackedCommitBaseline(config.repoOwner, config.repoName);
  const seedOnly = options.seedOnly ?? !hasBaseline;
  const commits = options.latestOnly ? currentCommits.slice(0, 1) : [...currentCommits].reverse();

  for (const commit of commits) {
    const tracked = await getTrackedCommitUpdate(config.repoOwner, config.repoName, commit.sha);
    const commitTitle = String(commit.commit?.message || 'Commit update').split('\n')[0];
    const committedAtIso = commit.commit?.author?.date || new Date().toISOString();

    if (!tracked && seedOnly) {
      await seedTrackedCommitUpdate({
        repoOwner: config.repoOwner,
        repoName: config.repoName,
        commitSha: commit.sha,
        commitTitle,
        commitUrl: commit.html_url,
        authorLogin: commit.author?.login || commit.commit?.author?.name || null,
        branchName: config.repoBranch,
        committedAtIso
      });
      continue;
    }

    if (!tracked) {
      await announceCommitUpdate(client, commit, config);
      continue;
    }

    if (tracked.committedAtIso === committedAtIso && tracked.commitTitle === commitTitle) {
      continue;
    }

    await announceCommitUpdate(client, commit, config);
  }
}

async function runPrUpdateSync(client, options = {}) {
  const runPR = options.runPR !== false;
  const runIssues = options.runIssues !== false;
  const runCommits = options.runCommits !== false;

  if (isRunning) {
    return;
  }

  isRunning = true;
  try {
    if (runPR) {
      await syncPrUpdates(client, options);
    }
    if (runIssues) {
      await syncIssueUpdates(client, options);
    }
    if (runCommits) {
      await syncCommitUpdates(client, options);
    }
  } catch (error) {
    console.error('PR update sync failed:', error);
  } finally {
    isRunning = false;
  }
}

function startPrUpdateService(client) {
  const config = getGithubConfig();
  if (!isGithubPrUpdatesEnabled(config)) {
    console.log('PR update service disabled. Fill GITHUB_REPO_OWNER, GITHUB_REPO_NAME, and PR_UPDATE_CHANNEL_ID to enable it.');
    return;
  }

  runPrUpdateSync(client).catch(() => {});

  prUpdateTimer = setInterval(() => {
    runPrUpdateSync(client).catch(() => {});
  }, config.pollIntervalMs);

  if (typeof prUpdateTimer.unref === 'function') {
    prUpdateTimer.unref();
  }
}

module.exports = {
  runPrUpdateSync,
  startPrUpdateService
};
