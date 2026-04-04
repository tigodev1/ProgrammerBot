const ROBLOX_UNIVERSE_BY_PLACE_URL = 'https://apis.roblox.com/universes/v1/places';
const ROBLOX_GAMES_URL = 'https://games.roblox.com/v1/games';
const ROBLOX_MULTI_PLACE_URL = 'https://games.roblox.com/v1/games/multiget-place-details';
const DEFAULT_TIMEOUT_MS = 12000;

function withTimeoutSignal(timeoutMs = DEFAULT_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.max(3000, Number(timeoutMs) || DEFAULT_TIMEOUT_MS));
  return { signal: controller.signal, cleanup: () => clearTimeout(timer) };
}

async function fetchJson(url, timeoutMs) {
  const { signal, cleanup } = withTimeoutSignal(timeoutMs);
  try {
    const response = await fetch(url, {
      headers: {
        'User-Agent': 'ProgrammerBot/1.0'
      },
      signal
    });

    if (!response.ok) {
      const body = await response.text();
      throw new Error(`HTTP ${response.status} from ${url} :: ${body.slice(0, 200)}`);
    }

    return await response.json();
  } finally {
    cleanup();
  }
}

function extractNumericId(text) {
  const value = String(text || '');
  const fromUrl = value.match(/roblox\.com\/games\/(\d+)/i);
  if (fromUrl?.[1]) {
    return fromUrl[1];
  }

  const explicit = value.match(/\b(?:place\s*id|placeid|place)\s*[:#-]?\s*(\d{4,})\b/i);
  if (explicit?.[1]) {
    return explicit[1];
  }

  const generic = value.match(/\b(\d{6,})\b/);
  if (generic?.[1]) {
    return generic[1];
  }

  return '';
}

function parseRobloxStatsToolRequest(text) {
  const value = String(text || '').trim();
  const explicitTool = value.match(/TOOL:\s*ROBLOX_STATS\s+(place_id|universe_id)\s*=\s*(\d+)/i);
  if (explicitTool) {
    return {
      type: 'roblox-stats',
      idType: explicitTool[1].toLowerCase(),
      idValue: explicitTool[2]
    };
  }

  const asksForRoblox = /\broblox\b/i.test(value);
  const asksForStats = /\b(likes?|dislikes?|votes?|visits?|favorites?|players?|playing|stats?)\b/i.test(value);
  const id = extractNumericId(value);
  if (asksForRoblox && asksForStats && id) {
    return {
      type: 'roblox-stats',
      idType: /\buniverse\b/i.test(value) ? 'universe_id' : 'place_id',
      idValue: id
    };
  }

  return null;
}

async function getUniverseIdFromPlaceId(placeId, timeoutMs) {
  const normalized = String(placeId || '').replace(/\D/g, '');
  if (!normalized) {
    throw new Error('Invalid place_id');
  }

  try {
    const payload = await fetchJson(`${ROBLOX_UNIVERSE_BY_PLACE_URL}/${normalized}/universe`, timeoutMs);
    if (payload?.universeId) {
      return String(payload.universeId);
    }
  } catch (_) {
    // fallback below
  }

  const fallback = await fetchJson(
    `${ROBLOX_MULTI_PLACE_URL}?placeIds=${encodeURIComponent(normalized)}`,
    timeoutMs
  );
  const first = Array.isArray(fallback) ? fallback[0] : null;
  if (!first?.universeId) {
    throw new Error(`Could not resolve universe ID for place ${normalized}.`);
  }
  return String(first.universeId);
}

function formatPercent(likes, dislikes) {
  const l = Number(likes || 0);
  const d = Number(dislikes || 0);
  const total = l + d;
  if (total <= 0) {
    return 'n/a';
  }
  return `${((l / total) * 100).toFixed(1)}%`;
}

async function fetchRobloxGameStats({ placeId, universeId, timeoutMs }) {
  const resolvedUniverseId = universeId || await getUniverseIdFromPlaceId(placeId, timeoutMs);
  const payload = await fetchJson(
    `${ROBLOX_GAMES_URL}?universeIds=${encodeURIComponent(resolvedUniverseId)}`,
    timeoutMs
  );
  const row = Array.isArray(payload?.data) ? payload.data[0] : null;
  if (!row) {
    throw new Error(`No Roblox game data found for universe ${resolvedUniverseId}.`);
  }

  return {
    placeId: placeId ? String(placeId) : String(row.rootPlaceId || ''),
    universeId: String(resolvedUniverseId),
    name: String(row.name || 'Unknown'),
    creator: String(row.creator?.name || row.creator?.id || 'Unknown'),
    playing: Number(row.playing || 0),
    visits: Number(row.visits || 0),
    favorites: Number(row.favoritedCount || 0),
    likes: Number(row.likeCount || 0),
    dislikes: Number(row.dislikeCount || 0),
    voteRatio: formatPercent(row.likeCount, row.dislikeCount),
    maxPlayers: Number(row.maxPlayers || 0),
    url: `https://www.roblox.com/games/${row.rootPlaceId || placeId || ''}`
  };
}

function toolResultToPromptBlock(result) {
  return [
    'TOOL_RESULT: ROBLOX_STATS',
    `name: ${result.name}`,
    `creator: ${result.creator}`,
    `place_id: ${result.placeId}`,
    `universe_id: ${result.universeId}`,
    `playing: ${result.playing}`,
    `visits: ${result.visits}`,
    `favorites: ${result.favorites}`,
    `likes: ${result.likes}`,
    `dislikes: ${result.dislikes}`,
    `like_ratio: ${result.voteRatio}`,
    `max_players: ${result.maxPlayers}`,
    `url: ${result.url}`
  ].join('\n');
}

async function runRobloxStatsTool(request, options = {}) {
  const timeoutMs = Number.parseInt(process.env.ROBLOX_TOOL_TIMEOUT_MS || String(DEFAULT_TIMEOUT_MS), 10);
  const result = await fetchRobloxGameStats({
    placeId: request.idType === 'place_id' ? request.idValue : '',
    universeId: request.idType === 'universe_id' ? request.idValue : '',
    timeoutMs: Number.isFinite(Number(options.timeoutMs)) ? Number(options.timeoutMs) : timeoutMs
  });

  return {
    raw: result,
    promptBlock: toolResultToPromptBlock(result)
  };
}

module.exports = {
  parseRobloxStatsToolRequest,
  runRobloxStatsTool
};
