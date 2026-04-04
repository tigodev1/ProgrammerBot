const { AttachmentBuilder } = require('discord.js');
const {
  createThreadSession,
  getThreadSession,
  markThreadInactive,
  updateThreadMemory
} = require('./databaseService');
const {
  buildAttachmentTextBlock,
  collectAttachmentContext,
  createCodeAttachmentPayloads,
  extractCodeBlocks,
  stripCodeBlocks
} = require('./attachmentService');
const { appendThreadLog, saveIssueNote, searchKnowledge } = require('./knowledgeService');
const { generatePollinationsReply } = require('./pollinationsService');

const MAX_MEMORY_MESSAGES = 24;
const MAX_DISCORD_MESSAGE_LENGTH = 1900;
const TYPING_INTERVAL_MS = 8000;
const threadQueues = new Map();

function buildSystemPrompt(context = {}) {
  const displayName = context.displayName || context.username || 'friend';
  const knowledge = Array.isArray(context.knowledge) ? context.knowledge : [];
  const hasImages = context.imageCount > 0;
  const hasTextFiles = context.textFileCount > 0;
  const fullProjectMode = Boolean(context.fullProjectMode);
  const robloxScaffoldMode = Boolean(context.robloxScaffoldMode);
  const knowledgeBlock = knowledge.length > 0
    ? `Relevant saved notes:\n${knowledge.map((item, index) => `Note ${index + 1}:\n${item.excerpt}`).join('\n\n')}`
    : 'Relevant saved notes: none';

  return [
    'You are ProgrammerBot, a fun, chill, sharp Discord assistant for coding and game-dev chats.',
    `Match the user tone naturally. If they are casual, be casual. If they are technical, be technical. Use the user name "${displayName}" sometimes when it feels natural.`,
    'A little personality is good. An occasional fitting emoji is fine, but do not overdo it.',
    'Keep useful Discord formatting when helpful: headings, bullet lists, and code fences.',
    'When fixing code, prioritize the corrected code and concrete solution.',
    'If returning code, put it in fenced code blocks and include FILE: filename.ext on the line before each code block when you know or can infer the filename.',
    'If returning multiple files, keep file paths clear and consistent.',
    'Prefer compact, readable formatting over long paragraphs.',
    fullProjectMode
      ? 'The user requested a full project. Include a clear PROJECT STRUCTURE block first, then all FILE blocks needed for a complete runnable scaffold.'
      : 'If project-wide changes are requested, include enough files to make the result runnable.',
    robloxScaffoldMode
      ? 'For Roblox full-project requests, include scripts that create required folders, remotes, and UI hierarchy (server/client setup) instead of only describing them.'
      : 'For Roblox requests, provide practical scripts with exact paths.',
    'If the user asks for only the file, do not include code inline outside the file attachment.',
    'If the user shared a screenshot of an error, inspect it and explain the likely problem and best fix.',
    'If the screenshot is not enough to safely fix the bug, ask for the full script clearly.',
    'If a full script is attached, edit that script directly and return a corrected version.',
    'Stay in the context of the current Discord thread conversation and use previous thread messages as memory.',
    hasImages ? 'The current user message includes image attachments you should inspect.' : 'The current user message does not include images.',
    hasTextFiles ? 'The current user message includes attached text/script files appended into the prompt.' : 'The current user message does not include attached script files.',
    knowledgeBlock
  ].join(' ');
}

function trimMemory(memory) {
  if (!Array.isArray(memory)) {
    return [];
  }

  return memory.slice(-MAX_MEMORY_MESSAGES).map((entry) => ({
    role: entry.role === 'assistant' ? 'assistant' : 'user',
    content: String(entry.content || '').slice(0, 6000)
  }));
}

function buildUserMessageParts(userContent, attachmentContext) {
  const parts = [];
  const textBlock = [userContent, buildAttachmentTextBlock(attachmentContext.textAttachments)]
    .filter(Boolean)
    .join('\n\n');

  parts.push({
    type: 'text',
    text: textBlock
  });

  for (const attachment of attachmentContext.imageAttachments) {
    parts.push({
      type: 'image_url',
      image_url: {
        url: attachment.url
      }
    });
  }

  return parts;
}

function toPollinationsMessages(memory, userContent, context, attachmentContext) {
  return [
    { role: 'system', content: buildSystemPrompt(context) },
    ...trimMemory(memory),
    {
      role: 'user',
      content: buildUserMessageParts(userContent, attachmentContext)
    }
  ];
}

function stripBotMention(message, botUserId) {
  const mentionPattern = new RegExp(`<@!?${botUserId}>`, 'g');
  return message.content.replace(mentionPattern, '').trim();
}

function queueThreadWork(threadId, work) {
  const previous = threadQueues.get(threadId) || Promise.resolve();
  const next = previous.catch(() => {}).then(work);
  threadQueues.set(threadId, next.finally(() => {
    if (threadQueues.get(threadId) === next) {
      threadQueues.delete(threadId);
    }
  }));
  return next;
}

function splitLongMessage(content) {
  const text = String(content || '').trim();
  if (text.length <= MAX_DISCORD_MESSAGE_LENGTH) {
    return text ? [text] : [];
  }

  const chunks = [];
  const lines = text.split('\n');
  let current = '';
  let inFence = false;
  let fenceHeader = '```';

  const pushChunk = () => {
    const next = current.trim();
    if (next) {
      chunks.push(next);
    }
    current = '';
  };

  const appendLine = (line) => {
    const prefix = current ? '\n' : '';
    const candidate = `${current}${prefix}${line}`;
    if (candidate.length <= MAX_DISCORD_MESSAGE_LENGTH) {
      current = candidate;
      return;
    }

    // If a single line is too long, split by words.
    const words = line.split(' ');
    for (const word of words) {
      const wordPrefix = current ? ' ' : '';
      const wordCandidate = `${current}${wordPrefix}${word}`;
      if (wordCandidate.length <= MAX_DISCORD_MESSAGE_LENGTH) {
        current = wordCandidate;
        continue;
      }

      if (inFence && current && !current.endsWith('\n```')) {
        current = `${current}\n\`\`\``;
      }
      pushChunk();
      if (inFence) {
        current = fenceHeader;
      }
      if (word.length > MAX_DISCORD_MESSAGE_LENGTH) {
        let remainder = word;
        while (remainder.length > MAX_DISCORD_MESSAGE_LENGTH) {
          current = remainder.slice(0, MAX_DISCORD_MESSAGE_LENGTH);
          pushChunk();
          current = inFence ? fenceHeader : '';
          remainder = remainder.slice(MAX_DISCORD_MESSAGE_LENGTH);
        }
        current = remainder;
      } else {
        current = word;
      }
    }
  };

  for (const line of lines) {
    const trimmed = line.trim();
    const isFence = trimmed.startsWith('```');
    if (isFence) {
      if (!inFence) {
        fenceHeader = trimmed || '```';
      }
      inFence = !inFence;
    }

    const candidatePrefix = current ? '\n' : '';
    const candidate = `${current}${candidatePrefix}${line}`;
    if (candidate.length > MAX_DISCORD_MESSAGE_LENGTH) {
      if (inFence && current && !current.endsWith('\n```')) {
        current = `${current}\n\`\`\``;
      }
      pushChunk();
      if (inFence) {
        current = fenceHeader;
      }
      appendLine(line);
    } else {
      current = candidate;
    }
  }

  if (inFence && current && !current.endsWith('\n```')) {
    current = `${current}\n\`\`\``;
  }

  if (current.trim()) {
    chunks.push(current.trim());
  }

  return chunks.filter(Boolean);
}

async function sendChunkedReply(target, content, replyToMessage = null) {
  const chunks = splitLongMessage(content);
  let first = true;

  for (const chunk of chunks) {
    if (replyToMessage && first) {
      await replyToMessage.reply({ content: chunk });
    } else {
      await target.send({ content: chunk });
    }
    first = false;
  }
}

function startTypingLoop(channel) {
  let active = true;
  const tick = async () => {
    if (!active) {
      return;
    }
    await channel.sendTyping().catch(() => {});
  };

  tick();
  const interval = setInterval(tick, TYPING_INTERVAL_MS);
  if (typeof interval.unref === 'function') {
    interval.unref();
  }

  return () => {
    active = false;
    clearInterval(interval);
  };
}

function buildUserContext(message, attachmentContext) {
  const content = String(message.content || '');
  return {
    username: message.author.username,
    displayName: message.member?.displayName || message.author.globalName || message.author.username,
    knowledge: searchKnowledge(`${content}\n${buildAttachmentTextBlock(attachmentContext.textAttachments)}`),
    imageCount: attachmentContext.imageAttachments.length,
    textFileCount: attachmentContext.textAttachments.length,
    preferredFileName: attachmentContext.textAttachments.length === 1 ? attachmentContext.textAttachments[0].name : '',
    fullProjectMode: wantsProjectScaffold(content),
    robloxScaffoldMode: wantsRobloxScaffold(content)
  };
}

function wantsFileOnly(text) {
  const value = String(text || '').toLowerCase();
  return (
    value.includes('send only the file') ||
    value.includes('only the file') ||
    value.includes('only send the file') ||
    value.includes('just the file') ||
    value.includes('send the file only')
  );
}

function wantsProjectScaffold(text) {
  const value = String(text || '').toLowerCase();
  return (
    value.includes('full project') ||
    value.includes('entire project') ||
    value.includes('whole project') ||
    value.includes('complete project') ||
    value.includes('project structure') ||
    value.includes('all files') ||
    value.includes('folder structure')
  );
}

function wantsRobloxScaffold(text) {
  const value = String(text || '').toLowerCase();
  return (
    value.includes('roblox') &&
    (
      value.includes('remotes') ||
      value.includes('folders') ||
      value.includes('startergui') ||
      value.includes('ui') ||
      value.includes('instances') ||
      value.includes('full project')
    )
  );
}

function buildProjectTree(paths) {
  const root = {};
  for (const rawPath of paths) {
    const path = String(rawPath || '').trim().replace(/\\/g, '/').replace(/^\/+/, '');
    if (!path) {
      continue;
    }
    const parts = path.split('/').filter(Boolean);
    let cursor = root;
    for (const part of parts) {
      if (!cursor[part]) {
        cursor[part] = {};
      }
      cursor = cursor[part];
    }
  }

  const lines = [];
  const walk = (node, prefix = '') => {
    const keys = Object.keys(node).sort((a, b) => a.localeCompare(b));
    keys.forEach((key, index) => {
      const isLast = index === keys.length - 1;
      lines.push(`${prefix}${isLast ? '└─' : '├─'} ${key}`);
      walk(node[key], `${prefix}${isLast ? '   ' : '│  '}`);
    });
  };
  walk(root);
  return lines.length > 0 ? lines.join('\n') : 'No file paths found.';
}

async function recordUserMessage(message) {
  appendThreadLog({
    threadId: message.channel.id,
    authorId: message.author.id,
    authorName: message.member?.displayName || message.author.username,
    content: message.content,
    createdAt: message.createdTimestamp
  });

  saveIssueNote({
    threadId: message.channel.id,
    guildId: message.guild?.id || '',
    authorId: message.author.id,
    authorName: message.member?.displayName || message.author.username,
    content: message.content,
    createdAt: message.createdTimestamp
  });
}

async function sendCodeAttachmentsIfPresent(channel, content, preferredName = '') {
  const payloads = createCodeAttachmentPayloads(content, preferredName);
  if (payloads.length === 0) {
    return false;
  }

  const attachments = payloads.map((payload) => new AttachmentBuilder(payload.buffer, { name: payload.name }));
  await channel.send({ files: attachments });
  return true;
}

async function sendAssistantResponse(channel, response, options = {}) {
  const preferredName = options.preferredFileName || '';
  const fileOnly = Boolean(options.fileOnly);
  const fullProjectMode = Boolean(options.fullProjectMode);
  const codeBlocks = extractCodeBlocks(response);
  const filePaths = codeBlocks
    .map((block, index) => String(block.fileName || '').trim() || `${preferredName || `programmerbot-response-${index + 1}`}`)
    .filter(Boolean);
  const hadFiles = codeBlocks.length > 0;
  const plainText = stripCodeBlocks(response);

  if (fileOnly && hadFiles) {
    await sendCodeAttachmentsIfPresent(channel, response, preferredName);
    return;
  }

  if (fullProjectMode && filePaths.length > 0) {
    const structure = buildProjectTree(filePaths);
    await sendChunkedReply(channel, `## Project Structure\n\`\`\`text\n${structure}\n\`\`\``, options.replyToMessage || null);
  }

  if (plainText) {
    await sendChunkedReply(channel, plainText, options.replyToMessage || null);
  }

  if (!hadFiles && !plainText) {
    await sendChunkedReply(channel, response, options.replyToMessage || null);
    return;
  }

  if (hadFiles) {
    await sendCodeAttachmentsIfPresent(channel, response, preferredName);
  }
}

async function handleMentionThreadStart(message, client) {
  if (!client.user) {
    return;
  }

  return queueThreadWork(message.id, async () => {
    const existingThread = message.hasThread ? await message.fetchThread().catch(() => null) : null;
    const thread = existingThread || await message.startThread({
      name: `ProgrammerBot - ${message.author.username}`.slice(0, 100),
      autoArchiveDuration: 1440,
      reason: `Bot mentioned by ${message.author.tag}`
    });

    const attachmentContext = await collectAttachmentContext(message);
    const initialPrompt = stripBotMention(message, client.user.id) || 'Say hi and ask how you can help.';
    const userContext = buildUserContext(message, attachmentContext);
    const stopTyping = startTypingLoop(thread);

    try {
      const response = await generatePollinationsReply([
        {
          role: 'system',
          content: buildSystemPrompt(userContext)
        },
        {
          role: 'user',
          content: buildUserMessageParts(initialPrompt, attachmentContext)
        }
      ]);

      const sessionMemory = trimMemory([
        { role: 'user', content: initialPrompt },
        { role: 'assistant', content: response }
      ]);

      await createThreadSession({
        threadId: thread.id,
        guildId: message.guild.id,
        parentChannelId: message.channel.id,
        rootMessageId: message.id,
        createdByUserId: message.author.id,
        memory: sessionMemory
      });

      appendThreadLog({
        threadId: thread.id,
        authorId: message.author.id,
        authorName: message.member?.displayName || message.author.username,
        content: [initialPrompt, buildAttachmentTextBlock(attachmentContext.textAttachments)].filter(Boolean).join('\n\n'),
        createdAt: message.createdTimestamp
      });
      appendThreadLog({
        threadId: thread.id,
        authorId: client.user.id,
        authorName: client.user.username,
        content: response,
        createdAt: Date.now()
      });

      await sendAssistantResponse(thread, response, {
        preferredFileName: userContext.preferredFileName,
        fileOnly: wantsFileOnly(initialPrompt),
        fullProjectMode: wantsProjectScaffold(initialPrompt)
      });
      return thread;
    } finally {
      stopTyping();
    }
  });
}

async function handleThreadConversationMessage(message) {
  return queueThreadWork(message.channel.id, async () => {
    const session = await getThreadSession(message.channel.id);
    if (!session?.isActive) {
      return false;
    }

    const userContent = String(message.content || '').trim();
    const attachmentContext = await collectAttachmentContext(message);
    const hasContent = userContent || attachmentContext.imageAttachments.length > 0 || attachmentContext.textAttachments.length > 0;
    if (!hasContent) {
      return false;
    }

    await recordUserMessage(message);
    const userContext = buildUserContext(message, attachmentContext);
    const stopTyping = startTypingLoop(message.channel);

    try {
      const response = await generatePollinationsReply(
        toPollinationsMessages(
          session.memory,
          userContent || 'Analyze the attached files or screenshot.',
          userContext,
          attachmentContext
        )
      );

      const nextMemory = trimMemory([
        ...session.memory,
        {
          role: 'user',
          content: [userContent, buildAttachmentTextBlock(attachmentContext.textAttachments)].filter(Boolean).join('\n\n') || '[attachment-only message]'
        },
        { role: 'assistant', content: response }
      ]);

      await updateThreadMemory(message.channel.id, nextMemory);
      appendThreadLog({
        threadId: message.channel.id,
        authorId: message.client.user.id,
        authorName: message.client.user.username,
        content: response,
        createdAt: Date.now()
      });

      await sendAssistantResponse(message.channel, response, {
        replyToMessage: message,
        preferredFileName: userContext.preferredFileName,
        fileOnly: wantsFileOnly(userContent),
        fullProjectMode: wantsProjectScaffold(userContent)
      });
      return true;
    } finally {
      stopTyping();
    }
  });
}

async function handleThreadDeleted(threadId) {
  await markThreadInactive(threadId);
}

module.exports = {
  handleMentionThreadStart,
  handleThreadConversationMessage,
  handleThreadDeleted
};
