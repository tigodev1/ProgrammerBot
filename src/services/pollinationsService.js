const POLLINATIONS_BASE_URL = 'https://gen.pollinations.ai/v1';
const DEFAULT_MODEL = 'gemini-fast';

function getPollinationsConfig() {
  return {
    apiKey: (process.env.POLLINATIONS_API_KEY || '').trim(),
    model: (process.env.POLLINATIONS_TEXT_MODEL || DEFAULT_MODEL).trim() || DEFAULT_MODEL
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

module.exports = {
  generatePollinationsReply
};
