const fs = require('node:fs');
const path = require('node:path');

const statsFilePath = path.join(__dirname, '..', '..', 'data', 'public-dashboard.json');
const statsDirPath = path.dirname(statsFilePath);
const STATS_WRITE_INTERVAL_MS = 30_000;

let writeInterval = null;

function ensureStatsDir() {
  if (!fs.existsSync(statsDirPath)) {
    fs.mkdirSync(statsDirPath, { recursive: true });
  }
}

function safePing(client) {
  const ping = Number(client?.ws?.ping);
  return Number.isFinite(ping) ? Math.round(ping) : 0;
}

function safeUptime(client) {
  const uptime = Number(client?.uptime);
  return Number.isFinite(uptime) ? Math.max(0, Math.round(uptime)) : 0;
}

function buildGuildSummary(client) {
  const guilds = [...(client?.guilds?.cache?.values() || [])]
    .map((guild) => ({
      id: guild.id,
      name: guild.name,
      memberCount: Number.isFinite(Number(guild.memberCount)) ? Number(guild.memberCount) : 0,
      joinedAt: guild.joinedTimestamp || null,
      preferredLocale: guild.preferredLocale || null
    }))
    .sort((a, b) => a.name.localeCompare(b.name));

  return {
    total: guilds.length,
    items: guilds
  };
}

function writePublicStatsSnapshot(client, reason = 'scheduled') {
  if (!client) {
    return;
  }

  ensureStatsDir();

  const payload = {
    generatedAt: Date.now(),
    reason,
    bot: {
      id: client.user?.id || null,
      tag: client.user?.tag || null
    },
    runtime: {
      uptimeMs: safeUptime(client),
      wsPingMs: safePing(client)
    },
    guilds: buildGuildSummary(client),
    commands: {
      total: client.commands?.size || 0,
      names: [...(client.commands?.keys() || [])].sort((a, b) => a.localeCompare(b))
    }
  };

  fs.writeFileSync(statsFilePath, JSON.stringify(payload, null, 2));
}

function startPublicStatsService(client) {
  if (!client) {
    return;
  }

  if (writeInterval) {
    clearInterval(writeInterval);
  }

  writePublicStatsSnapshot(client, 'startup');

  writeInterval = setInterval(() => {
    try {
      writePublicStatsSnapshot(client, 'interval');
    } catch (error) {
      console.error('Failed to write public dashboard stats:', error);
    }
  }, STATS_WRITE_INTERVAL_MS);

  if (typeof writeInterval.unref === 'function') {
    writeInterval.unref();
  }
}

module.exports = {
  startPublicStatsService,
  writePublicStatsSnapshot
};
