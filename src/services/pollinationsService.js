const POLLINATIONS_BASE_URL = 'https://gen.pollinations.ai/v1';
const POLLINATIONS_IMAGE_URL = 'https://image.pollinations.ai/prompt';
const DEFAULT_MODEL = 'gemini-fast';

function getPollinationsConfig() {
  return {
    apiKey: (process.env.POLLINATIONS_API_KEY || '').trim(),
    model: (process.env.POLLINATIONS_TEXT_MODEL || DEFAULT_MODEL).trim() || DEFAULT_MODEL,
    imageModel: (process.env.POLLINATIONS_IMAGE_MODEL || DEFAULT_MODEL).trim() || DEFAULT_MODEL
  };
}

async function generatePollinationsReply(messages) {
  const config = getPollinationsConfig();

  if (!config.apiKey) {
    throw new Error('POLLINATIONS_API_KEY is missing in .env.');
  }

  const response = await fetch(`${POLLINATIONS_BASE_URL}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${config.apiKey}`
    },
    body: JSON.stringify({
      model: config.model,
      messages
    })
  });

  if (!response.ok) {
    const body = await response.text();
    throw new Error(`Pollinations request failed (${response.status}): ${body}`);
  }

  const payload = await response.json();
  const content = payload?.choices?.[0]?.message?.content;

  if (typeof content !== 'string' || content.trim() === '') {
    throw new Error('Pollinations returned an empty response.');
  }

  return content.trim();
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
