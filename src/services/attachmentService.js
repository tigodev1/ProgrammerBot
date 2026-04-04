const { Buffer } = require('node:buffer');

const TEXT_EXTENSIONS = new Set([
  '.txt',
  '.lua',
  '.luau',
  '.js',
  '.ts',
  '.json',
  '.md',
  '.py',
  '.rb',
  '.java',
  '.cs',
  '.cpp',
  '.c',
  '.h',
  '.html',
  '.css',
  '.xml',
  '.yml',
  '.yaml'
]);

function getExtension(name) {
  const value = String(name || '').toLowerCase();
  const dot = value.lastIndexOf('.');
  return dot >= 0 ? value.slice(dot) : '';
}

function isImageAttachment(attachment) {
  const contentType = String(attachment?.contentType || '').toLowerCase();
  const url = String(attachment?.url || '').toLowerCase();
  return contentType.startsWith('image/') || /\.(png|jpg|jpeg|gif|webp|bmp)$/i.test(url);
}

function isTextAttachment(attachment) {
  const contentType = String(attachment?.contentType || '').toLowerCase();
  if (contentType.startsWith('text/')) {
    return true;
  }

  const extension = getExtension(attachment?.name);
  return TEXT_EXTENSIONS.has(extension);
}

async function fetchTextAttachment(attachment) {
  if (!attachment?.url) {
    return null;
  }

  const response = await fetch(attachment.url);
  if (!response.ok) {
    throw new Error(`Failed to fetch attachment ${attachment.name || attachment.url} (${response.status})`);
  }

  const text = await response.text();
  return {
    name: attachment.name || 'attachment.txt',
    content: text.slice(0, 30000)
  };
}

async function collectAttachmentContext(message) {
  const attachments = [...message.attachments.values()];
  const imageAttachments = attachments.filter(isImageAttachment);
  const textAttachments = [];

  for (const attachment of attachments) {
    if (!isTextAttachment(attachment)) {
      continue;
    }

    try {
      const file = await fetchTextAttachment(attachment);
      if (file) {
        textAttachments.push(file);
      }
    } catch (error) {
      console.error(`Failed to read text attachment ${attachment.name || attachment.id}:`, error);
    }
  }

  return {
    imageAttachments,
    textAttachments
  };
}

function buildAttachmentTextBlock(textAttachments) {
  if (!Array.isArray(textAttachments) || textAttachments.length === 0) {
    return '';
  }

  return textAttachments.map((file) => {
    return [
      `Attached file: ${file.name}`,
      '```',
      file.content,
      '```'
    ].join('\n');
  }).join('\n\n');
}

function extractCodeBlocks(text) {
  const blocks = [];
  const regex = /(?:FILE:\s*([^\n`]+)\n)?```([a-zA-Z0-9_.-]+)?\n?([\s\S]*?)```/g;
  let match;

  while ((match = regex.exec(String(text || ''))) !== null) {
    const fileName = String(match[1] || '').trim();
    const language = String(match[2] || '').trim();
    const code = String(match[3] || '').trim();
    if (code) {
      blocks.push({ fileName, language, code });
    }
  }

  return blocks;
}

function languageToExtension(language) {
  const value = String(language || '').toLowerCase();
  const mapping = {
    lua: '.lua',
    luau: '.luau',
    javascript: '.js',
    js: '.js',
    typescript: '.ts',
    ts: '.ts',
    json: '.json',
    python: '.py',
    py: '.py',
    html: '.html',
    css: '.css',
    yaml: '.yaml',
    yml: '.yml',
    markdown: '.md',
    md: '.md'
  };

  return mapping[value] || (value ? `.${value.replace(/[^a-z0-9_-]/gi, '')}` : '.txt');
}

function stripCodeBlocks(text) {
  return String(text || '')
    .replace(/(?:FILE:\s*[^\n`]+\n)?```[a-zA-Z0-9_.-]*\n?[\s\S]*?```/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function createCodeAttachmentPayloads(text, preferredName = '') {
  const blocks = extractCodeBlocks(text);
  if (blocks.length === 0) {
    return [];
  }

  return blocks.map((block, index) => {
    const preferredExtension = getExtension(preferredName);
    const extension = preferredExtension || languageToExtension(block.language);
    const baseName = block.fileName
      ? block.fileName
      : preferredName
        ? preferredName
        : `programmerbot-response-${index + 1}${extension}`;

    const normalizedName = baseName.includes('.')
      ? baseName
      : `${baseName}${extension}`;

    return {
      name: normalizedName.replace(/[^a-zA-Z0-9._-]/g, '_'),
      buffer: Buffer.from(block.code, 'utf8')
    };
  });
}

module.exports = {
  buildAttachmentTextBlock,
  collectAttachmentContext,
  createCodeAttachmentPayloads,
  extractCodeBlocks,
  stripCodeBlocks
};
