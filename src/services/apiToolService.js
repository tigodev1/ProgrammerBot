const net = require('node:net');

const DEFAULT_TIMEOUT_MS = 15000;
const DEFAULT_MAX_RESPONSE_CHARS = 12000;

function getToolConfig() {
  const timeoutMs = Number.parseInt(process.env.API_TOOL_TIMEOUT_MS || String(DEFAULT_TIMEOUT_MS), 10);
  const maxResponseChars = Number.parseInt(process.env.API_TOOL_MAX_RESPONSE_CHARS || String(DEFAULT_MAX_RESPONSE_CHARS), 10);
  const allowedHosts = String(process.env.API_TOOL_ALLOWED_HOSTS || '')
    .split(',')
    .map((host) => host.trim().toLowerCase())
    .filter(Boolean);

  return {
    timeoutMs: Number.isFinite(timeoutMs) ? Math.max(3000, timeoutMs) : DEFAULT_TIMEOUT_MS,
    maxResponseChars: Number.isFinite(maxResponseChars) ? Math.max(1000, maxResponseChars) : DEFAULT_MAX_RESPONSE_CHARS,
    allowedHosts
  };
}

function sanitizeUrlCandidate(value) {
  return String(value || '').trim().replace(/[)\],.;]+$/, '');
}

function extractFirstHttpUrl(text) {
  const match = String(text || '').match(/https?:\/\/[^\s<>"'`]+/i);
  return match ? sanitizeUrlCandidate(match[0]) : '';
}

function parseRequestedMethod(text) {
  const methodMatch = String(text || '').match(/\b(?:method|http)\s*[:=]?\s*(GET|POST|PUT|PATCH|DELETE)\b/i);
  return (methodMatch?.[1] || 'GET').toUpperCase();
}

function isPrivateIpv4(hostname) {
  const parts = hostname.split('.').map((p) => Number.parseInt(p, 10));
  if (parts.length !== 4 || parts.some((p) => !Number.isInteger(p) || p < 0 || p > 255)) {
    return false;
  }

  if (parts[0] === 10) return true;
  if (parts[0] === 127) return true;
  if (parts[0] === 169 && parts[1] === 254) return true;
  if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
  if (parts[0] === 192 && parts[1] === 168) return true;
  if (parts[0] === 0) return true;
  return false;
}

function isPrivateIpv6(hostname) {
  const value = hostname.toLowerCase();
  return value === '::1' || value.startsWith('fc') || value.startsWith('fd') || value.startsWith('fe80:');
}

function assertSafeUrl(urlValue, config) {
  let parsed;
  try {
    parsed = new URL(urlValue);
  } catch {
    throw new Error('Invalid URL for API tool call.');
  }

  if (!['http:', 'https:'].includes(parsed.protocol)) {
    throw new Error('Only http/https URLs are allowed.');
  }
  if (parsed.username || parsed.password) {
    throw new Error('Credentials in URL are not allowed.');
  }

  const host = parsed.hostname.toLowerCase();
  if (!host) {
    throw new Error('URL host is required.');
  }

  const blockedLiteralHosts = new Set(['localhost', '0.0.0.0']);
  if (blockedLiteralHosts.has(host) || host.endsWith('.local') || host.endsWith('.internal')) {
    throw new Error('Local/internal hosts are blocked for security.');
  }

  if (net.isIP(host) === 4 && isPrivateIpv4(host)) {
    throw new Error('Private IPv4 ranges are blocked for security.');
  }
  if (net.isIP(host) === 6 && isPrivateIpv6(host)) {
    throw new Error('Local/private IPv6 ranges are blocked for security.');
  }

  if (config.allowedHosts.length > 0 && !config.allowedHosts.includes(host)) {
    throw new Error(`Host "${host}" is not in API_TOOL_ALLOWED_HOSTS.`);
  }

  return parsed.toString();
}

function parseJsonBodyIfPresent(text) {
  const bodyMatch = String(text || '').match(/TOOL_BODY:\s*```json\s*([\s\S]*?)```/i);
  if (!bodyMatch?.[1]) {
    return undefined;
  }

  try {
    return JSON.parse(bodyMatch[1].trim());
  } catch {
    throw new Error('TOOL_BODY json is invalid.');
  }
}

function parseApiToolRequest(text) {
  const value = String(text || '').trim();

  const explicit = value.match(/TOOL:\s*HTTP_REQUEST\s+method=(GET|POST|PUT|PATCH|DELETE)\s+url=(https?:\/\/[^\s]+)/i);
  if (explicit) {
    return {
      type: 'http-request',
      method: explicit[1].toUpperCase(),
      url: sanitizeUrlCandidate(explicit[2]),
      body: parseJsonBodyIfPresent(value)
    };
  }

  const looksApiRelated = /\b(api|endpoint|request|response|json|status code|test this)\b/i.test(value);
  const url = extractFirstHttpUrl(value);
  if (looksApiRelated && url) {
    return {
      type: 'http-request',
      method: parseRequestedMethod(value),
      url,
      body: parseJsonBodyIfPresent(value)
    };
  }

  return null;
}

function withTimeoutSignal(timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  return { signal: controller.signal, clear: () => clearTimeout(timer) };
}

function normalizeResponsePayload(contentType, bodyText) {
  const isJson = String(contentType || '').toLowerCase().includes('application/json');
  if (!isJson) {
    return {
      preview: bodyText,
      json: null
    };
  }

  try {
    const parsed = JSON.parse(bodyText);
    return {
      preview: JSON.stringify(parsed, null, 2),
      json: parsed
    };
  } catch {
    return {
      preview: bodyText,
      json: null
    };
  }
}

function toolResultToPromptBlock(result) {
  return [
    'TOOL_RESULT: HTTP_REQUEST',
    `method: ${result.method}`,
    `url: ${result.url}`,
    `status: ${result.status}`,
    `ok: ${result.ok}`,
    `content_type: ${result.contentType}`,
    'response_preview:',
    result.preview
  ].join('\n');
}

async function runApiTool(request, options = {}) {
  const config = getToolConfig();
  const timeoutMs = Number.isFinite(Number(options.timeoutMs))
    ? Math.max(3000, Number(options.timeoutMs))
    : config.timeoutMs;

  const url = assertSafeUrl(request.url, config);
  const method = String(request.method || 'GET').toUpperCase();
  const headers = {
    Accept: 'application/json, text/plain;q=0.9, */*;q=0.8',
    'User-Agent': 'ProgrammerBot/1.0'
  };

  const init = {
    method,
    headers
  };

  if (request.body && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) {
    headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(request.body);
  }

  const { signal, clear } = withTimeoutSignal(timeoutMs);
  init.signal = signal;

  try {
    const response = await fetch(url, init);
    const contentType = response.headers.get('content-type') || '';
    const text = await response.text();
    const trimmedText = text.slice(0, config.maxResponseChars);
    const normalized = normalizeResponsePayload(contentType, trimmedText);

    const result = {
      method,
      url,
      status: response.status,
      ok: response.ok,
      contentType: contentType || 'unknown',
      preview: normalized.preview.slice(0, config.maxResponseChars),
      json: normalized.json
    };

    return {
      raw: result,
      promptBlock: toolResultToPromptBlock(result)
    };
  } finally {
    clear();
  }
}

module.exports = {
  parseApiToolRequest,
  runApiTool
};
