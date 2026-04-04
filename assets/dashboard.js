const state = {
  payload: null,
  csrfToken: ''
};

const el = {
  subtitle: document.getElementById('subtitle'),
  refreshBtn: document.getElementById('refreshBtn'),
  inviteBtn: document.getElementById('inviteBtn'),
  stats: document.getElementById('stats'),
  dbSummary: document.getElementById('dbSummary'),
  guildBody: document.getElementById('guildBody'),
  threadBody: document.getElementById('threadBody'),
  updatesBody: document.getElementById('updatesBody'),
  rawJson: document.getElementById('rawJson'),
  clearAllBtn: document.getElementById('clearAllBtn'),
  purgeImagesBtn: document.getElementById('purgeImagesBtn'),
  purgeKnowledgeBtn: document.getElementById('purgeKnowledgeBtn')
};

function esc(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function formatDate(ms) {
  const n = Number(ms);
  if (!Number.isFinite(n) || n <= 0) {
    return 'Unknown';
  }
  return new Date(n).toLocaleString();
}

async function runAction(action, body = {}, confirmText = '') {
  if (!state.payload?.viewer?.isPrivilegedViewer) {
    window.alert('Privileged IP required for data actions.');
    return;
  }
  if (confirmText && !window.confirm(confirmText)) {
    return;
  }

  const response = await fetch('./api/dashboard.php', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action, csrfToken: state.csrfToken, ...body })
  });
  const payload = await response.json();
  if (!response.ok || !payload?.ok) {
    throw new Error(payload?.error || `Action failed (${response.status})`);
  }
  applyPayload(payload);
}

function renderStats() {
  const stats = state.payload?.stats || {};
  const analytics = state.payload?.analytics || {};
  const cards = [
    ['Servers', stats.servers || 0],
    ['Commands', stats.commands || 0],
    ['Guild Rows', analytics.guildRows || 0],
    ['Thread Rows', analytics.threadRows || 0],
    ['PR Rows', analytics.prRows || 0],
    ['Issue Rows', analytics.issueRows || 0],
    ['Commit Rows', analytics.commitRows || 0],
    ['Gateway Ping', `${stats.wsPingMs || 0}ms`]
  ];
  el.stats.innerHTML = cards.map(([label, value]) => `
    <article class="chip">
      <div class="label">${esc(label)}</div>
      <div class="value">${esc(value)}</div>
    </article>
  `).join('');
}

function renderTables() {
  const rows = state.payload?.dataInformation?.tableRows || {};
  const guilds = rows.programmer_bot_guilds || [];
  const threads = rows.programmer_bot_threads || [];
  const prs = rows.programmer_bot_pr_updates || [];
  const issues = rows.programmer_bot_issue_updates || [];
  const commits = rows.programmer_bot_commit_updates || [];
  const updates = [...prs, ...issues, ...commits].slice(0, 500);

  el.guildBody.innerHTML = guilds.length
    ? guilds.map((row) => `
      <tr>
        <td class="mono">${esc(row.guild_id)}</td>
        <td>${esc(row.name)}</td>
        <td>${Number(row.is_active || 0) === 1 ? 'active' : 'inactive'}</td>
        <td>${esc(formatDate(row.last_seen_at))}</td>
        <td><button class="btn danger" data-act="del-guild" data-guild-id="${esc(row.guild_id)}">Delete</button></td>
      </tr>
    `).join('')
    : '<tr><td colspan="5" class="muted">No guild rows.</td></tr>';

  el.threadBody.innerHTML = threads.length
    ? threads.map((row) => `
      <tr>
        <td class="mono">${esc(row.thread_id)}</td>
        <td class="mono">${esc(row.guild_id)}</td>
        <td>${Number(row.is_active || 0) === 1 ? 'active' : 'inactive'}</td>
        <td>${esc(formatDate(row.updated_at))}</td>
        <td><button class="btn danger" data-act="del-thread" data-thread-id="${esc(row.thread_id)}">Delete</button></td>
      </tr>
    `).join('')
    : '<tr><td colspan="5" class="muted">No thread rows.</td></tr>';

  el.updatesBody.innerHTML = updates.length
    ? updates.map((row) => {
      const prNumber = row.pr_number ? Number(row.pr_number) : '';
      const issueNumber = row.issue_number ? Number(row.issue_number) : '';
      const commitSha = row.commit_sha ? String(row.commit_sha) : '';
      const type = prNumber ? 'PR' : issueNumber ? 'Issue' : 'Commit';
      const idValue = prNumber || issueNumber || commitSha.slice(0, 12);
      const act = prNumber ? 'del-pr' : issueNumber ? 'del-issue' : 'del-commit';
      const data = prNumber
        ? `data-pr-number="${esc(prNumber)}"`
        : issueNumber
          ? `data-issue-number="${esc(issueNumber)}"`
          : `data-commit-sha="${esc(commitSha)}"`;
      return `
        <tr>
          <td>${esc(type)}</td>
          <td class="mono">${esc(idValue)}</td>
          <td>${esc(row.repo_name || '')}</td>
          <td>${esc(formatDate(row.updated_at || row.created_at))}</td>
          <td><button class="btn danger" data-act="${act}" ${data}>Delete</button></td>
        </tr>
      `;
    }).join('')
    : '<tr><td colspan="5" class="muted">No update rows.</td></tr>';

  el.rawJson.textContent = JSON.stringify(state.payload?.dataInformation || {}, null, 2);
}

function applyPayload(payload) {
  state.payload = payload;
  if (payload?.csrfToken) {
    state.csrfToken = payload.csrfToken;
  }

  const botTag = payload?.bot?.tag || 'ProgrammerBot';
  el.subtitle.textContent = `${botTag} • refreshed ${formatDate(payload?.generatedAt)}`;

  if (payload?.inviteUrl) {
    el.inviteBtn.href = payload.inviteUrl;
  }

  const privileged = Boolean(payload?.viewer?.isPrivilegedViewer);
  el.dbSummary.textContent = privileged
    ? 'Privileged data mode enabled for this viewer IP.'
    : 'Data view locked. Connect from the privileged IP to inspect/delete records.';

  renderStats();
  if (privileged) {
    renderTables();
  } else {
    el.guildBody.innerHTML = '<tr><td colspan="5" class="muted">Locked</td></tr>';
    el.threadBody.innerHTML = '<tr><td colspan="5" class="muted">Locked</td></tr>';
    el.updatesBody.innerHTML = '<tr><td colspan="5" class="muted">Locked</td></tr>';
    el.rawJson.textContent = '{}';
  }
}

async function loadDashboard() {
  const response = await fetch('./api/dashboard.php', { cache: 'no-store' });
  if (!response.ok) {
    throw new Error(`Dashboard API failed (${response.status})`);
  }
  const payload = await response.json();
  applyPayload(payload);
}

function bindActions() {
  el.refreshBtn.addEventListener('click', () => loadDashboard().catch((error) => window.alert(error.message)));

  el.clearAllBtn.addEventListener('click', async () => {
    const typed = window.prompt('Type DELETE ALL to confirm full wipe:');
    if (typed !== 'DELETE ALL') {
      return;
    }
    await runAction('clear_all_data', {}, 'Final confirmation: wipe ProgrammerBot data?');
  });

  el.purgeImagesBtn.addEventListener('click', () => runAction('purge_generated_images', {}, 'Delete generated update images?'));
  el.purgeKnowledgeBtn.addEventListener('click', () => runAction('purge_knowledge_logs', {}, 'Delete knowledge logs and notes?'));

  document.addEventListener('click', (event) => {
    const button = event.target.closest('button[data-act]');
    if (!button) return;
    const act = String(button.dataset.act || '');
    if (act === 'del-guild') {
      runAction('delete_guild', { guildId: String(button.dataset.guildId || '') }, 'Delete this guild row?').catch((e) => window.alert(e.message));
    } else if (act === 'del-thread') {
      runAction('delete_thread', { threadId: String(button.dataset.threadId || '') }, 'Delete this thread row?').catch((e) => window.alert(e.message));
    } else if (act === 'del-pr') {
      runAction('delete_pr_update', { prNumber: Number(button.dataset.prNumber || 0) }, 'Delete this PR update row?').catch((e) => window.alert(e.message));
    } else if (act === 'del-issue') {
      runAction('delete_issue_update', { issueNumber: Number(button.dataset.issueNumber || 0) }, 'Delete this issue update row?').catch((e) => window.alert(e.message));
    } else if (act === 'del-commit') {
      runAction('delete_commit_update', { commitSha: String(button.dataset.commitSha || '') }, 'Delete this commit update row?').catch((e) => window.alert(e.message));
    }
  });
}

bindActions();
loadDashboard().catch((error) => {
  console.error(error);
  el.subtitle.textContent = 'Dashboard failed to load.';
});
