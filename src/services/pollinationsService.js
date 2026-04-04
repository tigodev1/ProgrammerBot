const POLLINATIONS_BASE_URL = 'https://gen.pollinations.ai/v1';
const POLLINATIONS_IMAGE_URL = 'https://image.pollinations.ai/prompt';
const DEFAULT_MODEL = 'gemini-fast';
const DEFAULT_TIMEOUT_MS = 45000;
const DEFAULT_MAX_RETRIES = 2;

function getPollinationsConfig() {
  const timeoutMs = Number.parseInt(process.env.POLLINATIONS_TIMEOUT_MS || String(DEFAULT_TIMEOUT_MS), 10);
  const maxRetries = Number.parseInt(process.env.POLLINATIONS_MAX_RETRIES || String(DEFAULT_MAX_RETRIES), 10);
  return {
    apiKey: (process.env.POLLINATIONS_API_KEY || '').trim(),
    model: (process.env.POLLINATIONS_TEXT_MODEL || DEFAULT_MODEL).trim() || DEFAULT_MODEL,
    imageModel: (process.env.POLLINATIONS_IMAGE_MODEL || DEFAULT_MODEL).trim() || DEFAULT_MODEL,
    timeoutMs: Number.isFinite(timeoutMs) ? Math.max(5000, timeoutMs) : DEFAULT_TIMEOUT_MS,
    maxRetries: Number.isFinite(maxRetries) ? Math.max(0, maxRetries) : DEFAULT_MAX_RETRIES
  };
}

function normalizeMessageContent(content) {
  if (typeof content === 'string') {
    return content.trim();
  }

  if (!Array.isArray(content)) {
    return '';
  }

  const text = content
    .map((item) => {
      if (typeof item === 'string') {
        return item;
      }
      if (item && typeof item.text === 'string') {
        return item.text;
      }
      return '';
    })
    .join('\n')
    .trim();

  return text;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function generatePollinationsReply(messages, options = {}) {
  const config = getPollinationsConfig();

  if (!config.apiKey) {
    throw new Error('POLLINATIONS_API_KEY is missing in .env.');
  }

  const model = String(options.model || config.model || DEFAULT_MODEL).trim() || DEFAULT_MODEL;
  const temperature = Number.isFinite(Number(options.temperature)) ? Number(options.temperature) : undefined;
  const maxTokens = Number.isFinite(Number(options.maxTokens)) ? Number(options.maxTokens) : undefined;
  const retries = Number.isFinite(Number(options.maxRetries)) ? Number(options.maxRetries) : config.maxRetries;
  const timeoutMs = Number.isFinite(Number(options.timeoutMs)) ? Number(options.timeoutMs) : config.timeoutMs;

  let lastError = null;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await fetch(`${POLLINATIONS_BASE_URL}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${config.apiKey}`
        },
        body: JSON.stringify({
          model,
          messages,
          ...(temperature === undefined ? {} : { temperature }),
          ...(maxTokens === undefined ? {} : { max_tokens: maxTokens })
        }),
        signal: controller.signal
      });

      if (!response.ok) {
        const body = await response.text();
        throw new Error(`Pollinations request failed (${response.status}): ${body}`);
      }

      const payload = await response.json();
      const content = normalizeMessageContent(payload?.choices?.[0]?.message?.content);

      if (!content) {
        throw new Error('Pollinations returned an empty response.');
      }

      return content;
    } catch (error) {
      lastError = error;
      if (attempt < retries) {
        await sleep(400 * (attempt + 1));
      }
    } finally {
      clearTimeout(timer);
    }
  }

  throw lastError || new Error('Pollinations request failed.');
}

async function generatePollinationsImage(prompt, options = {}) {
  const config = getPollinationsConfig();
  const width = Number.parseInt(options.width || '1024', 10);
  const height = Number.parseInt(options.height || '1024', 10);
  const model = String(options.model || config.imageModel || DEFAULT_MODEL).trim() || DEFAULT_MODEL;
  const seed = options.seed ? String(options.seed).trim() : '';
  const params = new URLSearchParams({
    width: String(Number.isFinite(width) ? width : 1024),
    height: String(Number.isFinite(height) ? height : 1024),
    model,
    nologo: 'true',
    private: 'true',
    enhance: 'false',
    safe: 'true'
  });

  if (seed) {
    params.set('seed', seed);
  }

  const response = await fetch(
    `${POLLINATIONS_IMAGE_URL}/${encodeURIComponent(prompt)}?${params.toString()}`,
    {
      headers: config.apiKey
        ? {
            Authorization: `Bearer ${config.apiKey}`
          }
        : undefined
    }
  );

  if (!response.ok) {
    const body = await response.text();
    throw new Error(`Pollinations image request failed (${response.status}): ${body}`);
  }

  const arrayBuffer = await response.arrayBuffer();
  return Buffer.from(arrayBuffer);
}

module.exports = {
  generatePollinationsReply,
  generatePollinationsImage
};
