const mysql = require('mysql2/promise');

let poolPromise = null;

function getMysqlConfig() {
  const host = (process.env.MYSQL_HOST || '').trim();
  const port = Number.parseInt(process.env.MYSQL_PORT || '3306', 10);
  const database = (process.env.MYSQL_DATABASE || '').trim();
  const user = (process.env.MYSQL_USER || '').trim();
  const password = process.env.MYSQL_PASSWORD || '';

  return {
    host,
    port: Number.isFinite(port) ? port : 3306,
    database,
    user,
    password
  };
}

function assertMysqlConfig(config) {
  const missing = [];
  if (!config.host) missing.push('MYSQL_HOST');
  if (!config.database) missing.push('MYSQL_DATABASE');
  if (!config.user) missing.push('MYSQL_USER');

  if (missing.length > 0) {
    throw new Error(`Missing MySQL environment variables: ${missing.join(', ')}`);
  }
}

function parseJsonSafe(value, fallback) {
  if (!value) {
    return fallback;
  }

  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

async function initializeSchema(pool) {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS programmer_bot_guilds (
      guild_id VARCHAR(32) NOT NULL,
      name VARCHAR(255) NOT NULL,
      owner_id VARCHAR(32) NULL,
      member_count INT UNSIGNED NOT NULL DEFAULT 0,
      joined_at BIGINT NULL,
      first_seen_at BIGINT NOT NULL,
      last_seen_at BIGINT NOT NULL,
      last_left_at BIGINT NULL,
      is_active TINYINT(1) NOT NULL DEFAULT 1,
      icon_url TEXT NULL,
      preferred_locale VARCHAR(32) NULL,
      features_json LONGTEXT NULL,
      metadata_json LONGTEXT NULL,
      PRIMARY KEY (guild_id),
      KEY idx_programmer_bot_guilds_active_seen (is_active, last_seen_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS programmer_bot_threads (
      thread_id VARCHAR(32) NOT NULL,
      guild_id VARCHAR(32) NOT NULL,
      parent_channel_id VARCHAR(32) NOT NULL,
      root_message_id VARCHAR(32) NOT NULL,
      created_by_user_id VARCHAR(32) NOT NULL,
      is_active TINYINT(1) NOT NULL DEFAULT 1,
      memory_json LONGTEXT NOT NULL,
      created_at BIGINT NOT NULL,
      updated_at BIGINT NOT NULL,
      PRIMARY KEY (thread_id),
      UNIQUE KEY uniq_programmer_bot_threads_root_message (root_message_id),
      KEY idx_programmer_bot_threads_guild_active (guild_id, is_active, updated_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS programmer_bot_pr_updates (
      repo_owner VARCHAR(100) NOT NULL,
      repo_name VARCHAR(100) NOT NULL,
      pr_number INT UNSIGNED NOT NULL,
      pr_title VARCHAR(255) NOT NULL,
      pr_url TEXT NOT NULL,
      author_login VARCHAR(100) NULL,
      state VARCHAR(32) NOT NULL,
      updated_at_iso VARCHAR(64) NOT NULL,
      last_announced_at BIGINT NULL,
      discord_message_id VARCHAR(32) NULL,
      summary_json LONGTEXT NULL,
      image_prompt TEXT NULL,
      created_at BIGINT NOT NULL,
      updated_at BIGINT NOT NULL,
      PRIMARY KEY (repo_owner, repo_name, pr_number),
      KEY idx_programmer_bot_pr_updates_repo_updated (repo_owner, repo_name, updated_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS programmer_bot_issue_updates (
      repo_owner VARCHAR(100) NOT NULL,
      repo_name VARCHAR(100) NOT NULL,
      issue_number INT UNSIGNED NOT NULL,
      issue_title VARCHAR(255) NOT NULL,
      issue_url TEXT NOT NULL,
      author_login VARCHAR(100) NULL,
      state VARCHAR(32) NOT NULL,
      updated_at_iso VARCHAR(64) NOT NULL,
      last_announced_at BIGINT NULL,
      discord_message_id VARCHAR(32) NULL,
      summary_json LONGTEXT NULL,
      image_prompt TEXT NULL,
      created_at BIGINT NOT NULL,
      updated_at BIGINT NOT NULL,
      PRIMARY KEY (repo_owner, repo_name, issue_number),
      KEY idx_programmer_bot_issue_updates_repo_updated (repo_owner, repo_name, updated_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS programmer_bot_commit_updates (
      repo_owner VARCHAR(100) NOT NULL,
      repo_name VARCHAR(100) NOT NULL,
      commit_sha VARCHAR(64) NOT NULL,
      commit_title VARCHAR(255) NOT NULL,
      commit_url TEXT NOT NULL,
      author_login VARCHAR(100) NULL,
      branch_name VARCHAR(100) NOT NULL,
      committed_at_iso VARCHAR(64) NOT NULL,
      last_announced_at BIGINT NULL,
      discord_message_id VARCHAR(32) NULL,
      summary_json LONGTEXT NULL,
      image_prompt TEXT NULL,
      created_at BIGINT NOT NULL,
      updated_at BIGINT NOT NULL,
      PRIMARY KEY (repo_owner, repo_name, commit_sha),
      KEY idx_programmer_bot_commit_updates_repo_updated (repo_owner, repo_name, updated_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
  `);
}

async function getDb() {
  if (!poolPromise) {
    poolPromise = (async () => {
      const config = getMysqlConfig();
      assertMysqlConfig(config);

      const pool = mysql.createPool({
        host: config.host,
        port: config.port,
        user: config.user,
        password: config.password,
        database: config.database,
        waitForConnections: true,
        connectionLimit: 10,
        queueLimit: 0,
        charset: 'utf8mb4'
      });

      await initializeSchema(pool);
      return pool;
    })();
  }

  return poolPromise;
}

function normalizeGuildRecord(guild) {
  if (!guild) {
    return null;
  }

  const features = Array.isArray(guild.features) ? guild.features : [];

  return {
    guildId: guild.id,
    name: guild.name || 'Unknown Guild',
    ownerId: guild.ownerId || null,
    memberCount: Number.isFinite(Number(guild.memberCount)) ? Number(guild.memberCount) : 0,
    joinedAt: guild.joinedTimestamp || null,
    iconUrl: typeof guild.iconURL === 'function' ? guild.iconURL({ size: 256 }) : null,
    preferredLocale: guild.preferredLocale || null,
    features,
    metadata: {
      description: guild.description || null,
      verificationLevel: guild.verificationLevel ?? null,
      nsfwLevel: guild.nsfwLevel ?? null,
      premiumTier: guild.premiumTier ?? null,
      vanityURLCode: guild.vanityURLCode || null
    }
  };
}

async function upsertGuild(rawGuild, seenAt = Date.now()) {
  const guild = normalizeGuildRecord(rawGuild);
  if (!guild) {
    return;
  }

  const db = await getDb();
  await db.execute(
    `
      INSERT INTO programmer_bot_guilds (
        guild_id,
        name,
        owner_id,
        member_count,
        joined_at,
        first_seen_at,
        last_seen_at,
        last_left_at,
        is_active,
        icon_url,
        preferred_locale,
        features_json,
        metadata_json
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, NULL, 1, ?, ?, ?, ?)
      ON DUPLICATE KEY UPDATE
        name = VALUES(name),
        owner_id = VALUES(owner_id),
        member_count = VALUES(member_count),
        joined_at = COALESCE(VALUES(joined_at), joined_at),
        last_seen_at = VALUES(last_seen_at),
        last_left_at = NULL,
        is_active = 1,
        icon_url = VALUES(icon_url),
        preferred_locale = VALUES(preferred_locale),
        features_json = VALUES(features_json),
        metadata_json = VALUES(metadata_json)
    `,
    [
      guild.guildId,
      guild.name,
      guild.ownerId,
      guild.memberCount,
      guild.joinedAt,
      seenAt,
      seenAt,
      guild.iconUrl,
      guild.preferredLocale,
      JSON.stringify(guild.features),
      JSON.stringify(guild.metadata)
    ]
  );
}

async function markGuildLeft(guildId, leftAt = Date.now()) {
  const db = await getDb();
  await db.execute(
    `
      UPDATE programmer_bot_guilds
      SET
        is_active = 0,
        last_left_at = ?,
        last_seen_at = ?
      WHERE guild_id = ?
    `,
    [leftAt, leftAt, guildId]
  );
}

async function syncClientGuilds(client) {
  if (!client?.guilds?.cache) {
    return;
  }

  const seenAt = Date.now();
  const guilds = [...client.guilds.cache.values()];

  for (const guild of guilds) {
    try {
      await upsertGuild(guild, seenAt);
    } catch (error) {
      console.error(`Failed to sync guild ${guild?.id || 'unknown'}:`, error);
    }
  }

  const activeIds = guilds.map((guild) => guild.id).filter(Boolean);
  const db = await getDb();

  if (activeIds.length === 0) {
    await db.execute(
      `
        UPDATE programmer_bot_guilds
        SET
          is_active = 0,
          last_left_at = COALESCE(last_left_at, ?),
          last_seen_at = ?
      `,
      [seenAt, seenAt]
    );
    return;
  }

  const placeholders = activeIds.map(() => '?').join(', ');
  await db.execute(
    `
      UPDATE programmer_bot_guilds
      SET
        is_active = 0,
        last_left_at = COALESCE(last_left_at, ?),
        last_seen_at = ?
      WHERE guild_id NOT IN (${placeholders})
    `,
    [seenAt, seenAt, ...activeIds]
  );
}

function mapThreadRow(row) {
  if (!row) {
    return null;
  }

  return {
    threadId: row.thread_id,
    guildId: row.guild_id,
    parentChannelId: row.parent_channel_id,
    rootMessageId: row.root_message_id,
    createdByUserId: row.created_by_user_id,
    isActive: Number(row.is_active ?? 0) === 1,
    memory: parseJsonSafe(row.memory_json, []),
    createdAt: Number(row.created_at || 0),
    updatedAt: Number(row.updated_at || 0)
  };
}

async function createThreadSession({
  threadId,
  guildId,
  parentChannelId,
  rootMessageId,
  createdByUserId,
  memory = [],
  now = Date.now()
}) {
  const db = await getDb();
  await db.execute(
    `
      INSERT INTO programmer_bot_threads (
        thread_id,
        guild_id,
        parent_channel_id,
        root_message_id,
        created_by_user_id,
        is_active,
        memory_json,
        created_at,
        updated_at
      )
      VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?)
      ON DUPLICATE KEY UPDATE
        guild_id = VALUES(guild_id),
        parent_channel_id = VALUES(parent_channel_id),
        root_message_id = VALUES(root_message_id),
        created_by_user_id = VALUES(created_by_user_id),
        is_active = 1,
        memory_json = VALUES(memory_json),
        updated_at = VALUES(updated_at)
    `,
    [
      threadId,
      guildId,
      parentChannelId,
      rootMessageId,
      createdByUserId,
      JSON.stringify(memory),
      now,
      now
    ]
  );

  return getThreadSession(threadId);
}

async function getThreadSession(threadId) {
  const db = await getDb();
  const [rows] = await db.execute(
    `
      SELECT *
      FROM programmer_bot_threads
      WHERE thread_id = ?
      LIMIT 1
    `,
    [threadId]
  );

  return mapThreadRow(rows[0]);
}

async function updateThreadMemory(threadId, memory, now = Date.now()) {
  const db = await getDb();
  await db.execute(
    `
      UPDATE programmer_bot_threads
      SET
        memory_json = ?,
        is_active = 1,
        updated_at = ?
      WHERE thread_id = ?
    `,
    [JSON.stringify(memory), now, threadId]
  );
}

async function markThreadInactive(threadId, now = Date.now()) {
  const db = await getDb();
  await db.execute(
    `
      UPDATE programmer_bot_threads
      SET
        is_active = 0,
        updated_at = ?
      WHERE thread_id = ?
    `,
    [now, threadId]
  );
}

function mapPrUpdateRow(row) {
  if (!row) {
    return null;
  }

  return {
    repoOwner: row.repo_owner,
    repoName: row.repo_name,
    prNumber: Number(row.pr_number),
    prTitle: row.pr_title,
    prUrl: row.pr_url,
    authorLogin: row.author_login,
    state: row.state,
    updatedAtIso: row.updated_at_iso,
    lastAnnouncedAt: row.last_announced_at ? Number(row.last_announced_at) : null,
    discordMessageId: row.discord_message_id || null,
    summary: parseJsonSafe(row.summary_json, null),
    imagePrompt: row.image_prompt || '',
    createdAt: Number(row.created_at || 0),
    updatedAt: Number(row.updated_at || 0)
  };
}

function mapIssueUpdateRow(row) {
  if (!row) {
    return null;
  }

  return {
    repoOwner: row.repo_owner,
    repoName: row.repo_name,
    issueNumber: Number(row.issue_number),
    issueTitle: row.issue_title,
    issueUrl: row.issue_url,
    authorLogin: row.author_login,
    state: row.state,
    updatedAtIso: row.updated_at_iso,
    lastAnnouncedAt: row.last_announced_at ? Number(row.last_announced_at) : null,
    discordMessageId: row.discord_message_id || null,
    summary: parseJsonSafe(row.summary_json, null),
    imagePrompt: row.image_prompt || '',
    createdAt: Number(row.created_at || 0),
    updatedAt: Number(row.updated_at || 0)
  };
}

function mapCommitUpdateRow(row) {
  if (!row) {
    return null;
  }

  return {
    repoOwner: row.repo_owner,
    repoName: row.repo_name,
    commitSha: row.commit_sha,
    commitTitle: row.commit_title,
    commitUrl: row.commit_url,
    authorLogin: row.author_login,
    branchName: row.branch_name,
    committedAtIso: row.committed_at_iso,
    lastAnnouncedAt: row.last_announced_at ? Number(row.last_announced_at) : null,
    discordMessageId: row.discord_message_id || null,
    summary: parseJsonSafe(row.summary_json, null),
    imagePrompt: row.image_prompt || '',
    createdAt: Number(row.created_at || 0),
    updatedAt: Number(row.updated_at || 0)
  };
}

async function hasTrackedPrBaseline(repoOwner, repoName) {
  const db = await getDb();
  const [rows] = await db.execute(
    `
      SELECT COUNT(*) AS total
      FROM programmer_bot_pr_updates
      WHERE repo_owner = ? AND repo_name = ?
    `,
    [repoOwner, repoName]
  );

  return Number(rows[0]?.total || 0) > 0;
}

async function getTrackedPrUpdate(repoOwner, repoName, prNumber) {
  const db = await getDb();
  const [rows] = await db.execute(
    `
      SELECT *
      FROM programmer_bot_pr_updates
      WHERE repo_owner = ? AND repo_name = ? AND pr_number = ?
      LIMIT 1
    `,
    [repoOwner, repoName, prNumber]
  );

  return mapPrUpdateRow(rows[0]);
}

async function hasTrackedIssueBaseline(repoOwner, repoName) {
  const db = await getDb();
  const [rows] = await db.execute(
    `
      SELECT COUNT(*) AS total
      FROM programmer_bot_issue_updates
      WHERE repo_owner = ? AND repo_name = ?
    `,
    [repoOwner, repoName]
  );

  return Number(rows[0]?.total || 0) > 0;
}

async function getTrackedIssueUpdate(repoOwner, repoName, issueNumber) {
  const db = await getDb();
  const [rows] = await db.execute(
    `
      SELECT *
      FROM programmer_bot_issue_updates
      WHERE repo_owner = ? AND repo_name = ? AND issue_number = ?
      LIMIT 1
    `,
    [repoOwner, repoName, issueNumber]
  );

  return mapIssueUpdateRow(rows[0]);
}

async function hasTrackedCommitBaseline(repoOwner, repoName) {
  const db = await getDb();
  const [rows] = await db.execute(
    `
      SELECT COUNT(*) AS total
      FROM programmer_bot_commit_updates
      WHERE repo_owner = ? AND repo_name = ?
    `,
    [repoOwner, repoName]
  );

  return Number(rows[0]?.total || 0) > 0;
}

async function getTrackedCommitUpdate(repoOwner, repoName, commitSha) {
  const db = await getDb();
  const [rows] = await db.execute(
    `
      SELECT *
      FROM programmer_bot_commit_updates
      WHERE repo_owner = ? AND repo_name = ? AND commit_sha = ?
      LIMIT 1
    `,
    [repoOwner, repoName, commitSha]
  );

  return mapCommitUpdateRow(rows[0]);
}

async function seedTrackedPrUpdate({
  repoOwner,
  repoName,
  prNumber,
  prTitle,
  prUrl,
  authorLogin,
  state,
  updatedAtIso,
  now = Date.now()
}) {
  const db = await getDb();
  await db.execute(
    `
      INSERT INTO programmer_bot_pr_updates (
        repo_owner,
        repo_name,
        pr_number,
        pr_title,
        pr_url,
        author_login,
        state,
        updated_at_iso,
        last_announced_at,
        discord_message_id,
        summary_json,
        image_prompt,
        created_at,
        updated_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL, NULL, ?, ?)
      ON DUPLICATE KEY UPDATE
        pr_title = VALUES(pr_title),
        pr_url = VALUES(pr_url),
        author_login = VALUES(author_login),
        state = VALUES(state),
        updated_at_iso = VALUES(updated_at_iso),
        updated_at = VALUES(updated_at)
    `,
    [
      repoOwner,
      repoName,
      prNumber,
      prTitle,
      prUrl,
      authorLogin,
      state,
      updatedAtIso,
      now,
      now
    ]
  );
}

async function markPrUpdateAnnounced({
  repoOwner,
  repoName,
  prNumber,
  prTitle,
  prUrl,
  authorLogin,
  state,
  updatedAtIso,
  discordMessageId,
  summaryJson,
  imagePrompt,
  now = Date.now()
}) {
  const db = await getDb();
  await db.execute(
    `
      INSERT INTO programmer_bot_pr_updates (
        repo_owner,
        repo_name,
        pr_number,
        pr_title,
        pr_url,
        author_login,
        state,
        updated_at_iso,
        last_announced_at,
        discord_message_id,
        summary_json,
        image_prompt,
        created_at,
        updated_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON DUPLICATE KEY UPDATE
        pr_title = VALUES(pr_title),
        pr_url = VALUES(pr_url),
        author_login = VALUES(author_login),
        state = VALUES(state),
        updated_at_iso = VALUES(updated_at_iso),
        last_announced_at = VALUES(last_announced_at),
        discord_message_id = VALUES(discord_message_id),
        summary_json = VALUES(summary_json),
        image_prompt = VALUES(image_prompt),
        updated_at = VALUES(updated_at)
    `,
    [
      repoOwner,
      repoName,
      prNumber,
      prTitle,
      prUrl,
      authorLogin,
      state,
      updatedAtIso,
      now,
      discordMessageId || null,
      summaryJson ? JSON.stringify(summaryJson) : null,
      imagePrompt || null,
      now,
      now
    ]
  );
}

async function seedTrackedIssueUpdate({
  repoOwner,
  repoName,
  issueNumber,
  issueTitle,
  issueUrl,
  authorLogin,
  state,
  updatedAtIso,
  now = Date.now()
}) {
  const db = await getDb();
  await db.execute(
    `
      INSERT INTO programmer_bot_issue_updates (
        repo_owner,
        repo_name,
        issue_number,
        issue_title,
        issue_url,
        author_login,
        state,
        updated_at_iso,
        last_announced_at,
        discord_message_id,
        summary_json,
        image_prompt,
        created_at,
        updated_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL, NULL, ?, ?)
      ON DUPLICATE KEY UPDATE
        issue_title = VALUES(issue_title),
        issue_url = VALUES(issue_url),
        author_login = VALUES(author_login),
        state = VALUES(state),
        updated_at_iso = VALUES(updated_at_iso),
        updated_at = VALUES(updated_at)
    `,
    [
      repoOwner,
      repoName,
      issueNumber,
      issueTitle,
      issueUrl,
      authorLogin,
      state,
      updatedAtIso,
      now,
      now
    ]
  );
}

async function markIssueUpdateAnnounced({
  repoOwner,
  repoName,
  issueNumber,
  issueTitle,
  issueUrl,
  authorLogin,
  state,
  updatedAtIso,
  discordMessageId,
  summaryJson,
  imagePrompt,
  now = Date.now()
}) {
  const db = await getDb();
  await db.execute(
    `
      INSERT INTO programmer_bot_issue_updates (
        repo_owner,
        repo_name,
        issue_number,
        issue_title,
        issue_url,
        author_login,
        state,
        updated_at_iso,
        last_announced_at,
        discord_message_id,
        summary_json,
        image_prompt,
        created_at,
        updated_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON DUPLICATE KEY UPDATE
        issue_title = VALUES(issue_title),
        issue_url = VALUES(issue_url),
        author_login = VALUES(author_login),
        state = VALUES(state),
        updated_at_iso = VALUES(updated_at_iso),
        last_announced_at = VALUES(last_announced_at),
        discord_message_id = VALUES(discord_message_id),
        summary_json = VALUES(summary_json),
        image_prompt = VALUES(image_prompt),
        updated_at = VALUES(updated_at)
    `,
    [
      repoOwner,
      repoName,
      issueNumber,
      issueTitle,
      issueUrl,
      authorLogin,
      state,
      updatedAtIso,
      now,
      discordMessageId || null,
      summaryJson ? JSON.stringify(summaryJson) : null,
      imagePrompt || null,
      now,
      now
    ]
  );
}

async function seedTrackedCommitUpdate({
  repoOwner,
  repoName,
  commitSha,
  commitTitle,
  commitUrl,
  authorLogin,
  branchName,
  committedAtIso,
  now = Date.now()
}) {
  const db = await getDb();
  await db.execute(
    `
      INSERT INTO programmer_bot_commit_updates (
        repo_owner,
        repo_name,
        commit_sha,
        commit_title,
        commit_url,
        author_login,
        branch_name,
        committed_at_iso,
        last_announced_at,
        discord_message_id,
        summary_json,
        image_prompt,
        created_at,
        updated_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL, NULL, ?, ?)
      ON DUPLICATE KEY UPDATE
        commit_title = VALUES(commit_title),
        commit_url = VALUES(commit_url),
        author_login = VALUES(author_login),
        branch_name = VALUES(branch_name),
        committed_at_iso = VALUES(committed_at_iso),
        updated_at = VALUES(updated_at)
    `,
    [
      repoOwner,
      repoName,
      commitSha,
      commitTitle,
      commitUrl,
      authorLogin,
      branchName,
      committedAtIso,
      now,
      now
    ]
  );
}

async function markCommitUpdateAnnounced({
  repoOwner,
  repoName,
  commitSha,
  commitTitle,
  commitUrl,
  authorLogin,
  branchName,
  committedAtIso,
  discordMessageId,
  summaryJson,
  imagePrompt,
  now = Date.now()
}) {
  const db = await getDb();
  await db.execute(
    `
      INSERT INTO programmer_bot_commit_updates (
        repo_owner,
        repo_name,
        commit_sha,
        commit_title,
        commit_url,
        author_login,
        branch_name,
        committed_at_iso,
        last_announced_at,
        discord_message_id,
        summary_json,
        image_prompt,
        created_at,
        updated_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON DUPLICATE KEY UPDATE
        commit_title = VALUES(commit_title),
        commit_url = VALUES(commit_url),
        author_login = VALUES(author_login),
        branch_name = VALUES(branch_name),
        committed_at_iso = VALUES(committed_at_iso),
        last_announced_at = VALUES(last_announced_at),
        discord_message_id = VALUES(discord_message_id),
        summary_json = VALUES(summary_json),
        image_prompt = VALUES(image_prompt),
        updated_at = VALUES(updated_at)
    `,
    [
      repoOwner,
      repoName,
      commitSha,
      commitTitle,
      commitUrl,
      authorLogin,
      branchName,
      committedAtIso,
      now,
      discordMessageId || null,
      summaryJson ? JSON.stringify(summaryJson) : null,
      imagePrompt || null,
      now,
      now
    ]
  );
}

module.exports = {
  getDb,
  upsertGuild,
  markGuildLeft,
  syncClientGuilds,
  createThreadSession,
  getThreadSession,
  updateThreadMemory,
  markThreadInactive,
  getTrackedCommitUpdate,
  getTrackedPrUpdate,
  getTrackedIssueUpdate,
  hasTrackedCommitBaseline,
  hasTrackedPrBaseline,
  hasTrackedIssueBaseline,
  markCommitUpdateAnnounced,
  markPrUpdateAnnounced,
  markIssueUpdateAnnounced,
  seedTrackedCommitUpdate,
  seedTrackedPrUpdate,
  seedTrackedIssueUpdate
};
