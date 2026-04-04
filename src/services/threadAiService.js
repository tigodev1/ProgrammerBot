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
const {
  appendThreadLog,
  getRecentThreadMessages,
  getUserHistoryInThread,
  saveIssueNote,
  searchKnowledge
} = require('./knowledgeService');
const { generatePollinationsReply } = require('./pollinationsService');
const { parseApiToolRequest, runApiTool } = require('./apiToolService');

const MAX_MEMORY_MESSAGES = Number.parseInt(process.env.THREAD_MEMORY_MAX_MESSAGES || '28', 10) || 28;
const MAX_DISCORD_MESSAGE_LENGTH = 1900;
const MAX_CONTEXT_MESSAGES = Number.parseInt(process.env.THREAD_CONTEXT_MAX_MESSAGES || '10', 10) || 10;
const MAX_USER_HISTORY_MESSAGES = Number.parseInt(process.env.THREAD_USER_HISTORY_MAX_MESSAGES || '6', 10) || 6;
const TYPING_INTERVAL_MS = 8000;
const threadQueues = new Map();

function getBotIdentity() {
  return {
    botName: (process.env.BOT_PUBLIC_NAME || 'ProgrammerBot').trim() || 'ProgrammerBot',
    creatorName: (process.env.BOT_CREATOR_NAME || process.env.PR_UPDATE_AUTHOR_NAME || 'tigo').trim() || 'tigo',
    creatorProfileUrl: (process.env.BOT_CREATOR_PROFILE_URL || '').trim()
  };
}

async function gatherGuildFacts(message) {
  const guild = message.guild;
  if (!guild) {
    return {
      guildId: '',
      guildName: '',
      ownerId: '',
      ownerTag: '',
      memberCount: 0,
      botGuildCount: message.client?.guilds?.cache?.size || 0
    };
  }

  let ownerTag = '';
  try {
    const owner = await guild.fetchOwner();
    ownerTag = owner?.user?.tag || owner?.user?.username || '';
  } catch {
    ownerTag = '';
  }

  return {
    guildId: guild.id,
    guildName: guild.name || '',
    ownerId: guild.ownerId || '',
    ownerTag,
    memberCount: Number(guild.memberCount || 0),
    botGuildCount: message.client?.guilds?.cache?.size || 0
  };
}

function detectConversationTone(text) {
  const value = String(text || '').toLowerCase();
  const technicalHits = [
    'stack',
    'trace',
    'exception',
    'compile',
    'type error',
    'api',
    'endpoint',
    'database',
    'migration',
    'latency'
  ].filter((token) => value.includes(token)).length;
  const casualHits = [
    'lol',
    'lmao',
    'bro',
    'bruh',
    'pls',
    'pleasee',
    'idk',
    'thx',
    'thanks'
  ].filter((token) => value.includes(token)).length;
  const urgencyHits = [
    'urgent',
    'asap',
    'right now',
    'quick',
    'fast'
  ].filter((token) => value.includes(token)).length;

  if (technicalHits >= 2 && technicalHits >= casualHits) {
    return urgencyHits > 0 ? 'technical-urgent' : 'technical';
  }
  if (casualHits > technicalHits) {
    return urgencyHits > 0 ? 'casual-urgent' : 'casual';
  }
  return urgencyHits > 0 ? 'neutral-urgent' : 'neutral';
}

function detectPrimaryIntent(text, attachmentContext = {}) {
  const value = String(text || '').toLowerCase();

  if (value.includes('full project') || value.includes('complete project') || value.includes('project structure')) {
    return 'project-scaffold';
  }
  if (value.includes('debug') || value.includes('error') || value.includes('not working') || value.includes('fix')) {
    return 'debugging';
  }
  if (value.includes('refactor') || value.includes('improve') || value.includes('optimize')) {
    return 'refactor';
  }
  if (value.includes('explain') || value.includes('what does') || value.includes('how does')) {
    return 'explanation';
  }
  if ((attachmentContext.textAttachments || []).length > 0) {
    return 'file-edit';
  }
  if ((attachmentContext.imageAttachments || []).length > 0) {
    return 'screenshot-analysis';
  }

  return 'general-help';
}

function formatRecentContext(entries) {
  if (!Array.isArray(entries) || entries.length === 0) {
    return 'Recent thread context: none';
  }

  const lines = entries.map((entry, index) => {
    const author = entry.authorName || 'unknown';
    const shortContent = String(entry.content || '').replace(/\s+/g, ' ').slice(0, 260);
    return `${index + 1}. ${author}: ${shortContent}`;
  });

  return `Recent thread context:\n${lines.join('\n')}`;
}

function formatUserHistory(entries, displayName) {
  if (!Array.isArray(entries) || entries.length === 0) {
    return `${displayName}'s thread history: none`;
  }

  const lines = entries.map((entry, index) => {
    const shortContent = String(entry.content || '').replace(/\s+/g, ' ').slice(0, 220);
    return `${index + 1}. ${shortContent}`;
  });

  return `${displayName}'s recent preferences/messages:\n${lines.join('\n')}`;
}

function buildSystemPrompt(context = {}) {
  const identity = context.identity || getBotIdentity();
  const displayName = context.displayName || context.username || 'friend';
  const knowledge = Array.isArray(context.knowledge) ? context.knowledge : [];
  const hasImages = context.imageCount > 0;
  const hasTextFiles = context.textFileCount > 0;
  const fullProjectMode = Boolean(context.fullProjectMode);
  const robloxScaffoldMode = Boolean(context.robloxScaffoldMode);
  const tone = context.tone || 'neutral';
  const intent = context.intent || 'general-help';
  const guildFacts = context.guildFacts || {};
  const recentContext = formatRecentContext(context.recentThreadMessages);
  const userHistory = formatUserHistory(context.userHistory, displayName);
  const knowledgeBlock = knowledge.length > 0
    ? `Relevant saved notes:\n${knowledge.map((item, index) => `Note ${index + 1}:\n${item.excerpt}`).join('\n\n')}`
    : 'Relevant saved notes: none';

  return [
    `You are ${identity.botName}, an advanced Discord bot assistant focused on practical help, fast debugging, and clean implementations.`,
    `You were created by ${identity.creatorName}${identity.creatorProfileUrl ? ` (${identity.creatorProfileUrl})` : ''}. Never claim to be Google, OpenAI, or any base model identity.`,
    `When asked who made you, answer with "${identity.creatorName}" and stay in bot persona.`,
    `Current Discord context: guild="${guildFacts.guildName || 'unknown'}" guild_id="${guildFacts.guildId || ''}" owner_id="${guildFacts.ownerId || ''}" owner_tag="${guildFacts.ownerTag || ''}" member_count="${guildFacts.memberCount || 0}" bot_total_guilds="${guildFacts.botGuildCount || 0}".`,
    `The current user is "${displayName}". Keep rapport friendly and natural, and match their tone style: ${tone}.`,
    `Detected request intent: ${intent}. Prioritize your structure and output around this intent.`,
    'Use a chill but competent vibe. You may use small, context-relevant emojis, but keep it professional and not spammy.',
    'Prefer concise, high-signal responses. Use short sections, bullets when useful, and minimal fluff.',
    'When fixing code: quickly state root cause, then provide corrected code and exact steps.',
    'When unsure, ask one sharp clarifying question instead of guessing risky details.',
    'Keep Discord formatting clean: headings, bullet points, and code fences when needed.',
    'Use FILE: filename.ext only for actual source/project files that should be attached.',
    'For command snippets, quick examples, or partial notes, use normal fenced code blocks without FILE:.',
    'If returning multiple files, keep path naming stable and consistent.',
    'If asked to send only files, avoid extra inline code and prioritize attachments.',
    'If a screenshot implies an error, diagnose likely cause, provide fix steps, and request full script if confidence is low.',
    'When the user asks for a full project, include complete runnable scaffolding and do not omit critical files.',
    'When replying in long technical answers, prioritize the most useful code first, then extra explanation.',
    'You can request live API execution when needed.',
    'If and only if live API data is needed, respond with exactly one line and no extra text: TOOL: HTTP_REQUEST method=GET url=https://example.com/endpoint',
    'For POST/PUT/PATCH/DELETE with JSON, include TOOL_BODY markdown in the user-visible context when needed.',
    'After tool results are provided, summarize key results and explain what they mean.',
    fullProjectMode
      ? 'The user requested a full project. Include a clear PROJECT STRUCTURE block first, then all FILE blocks needed for a complete runnable scaffold.'
      : 'If project-wide changes are requested, include enough files to make the result runnable.',
    robloxScaffoldMode
      ? 'For Roblox full-project requests, include scripts that create required folders, remotes, and UI hierarchy (server/client setup) instead of only describing them.'
      : 'For Roblox requests, provide practical scripts with exact paths.',
    recentContext,
    userHistory,
    'Stay in the context of this Discord thread and keep continuity with previous messages.',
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

async function buildUserContext(message, attachmentContext, options = {}) {
  const content = String(message.content || '');
  const threadId = String(options.threadId || message.channel?.id || '');
  const userId = String(message.author?.id || '');
  const textAttachmentBlock = buildAttachmentTextBlock(attachmentContext.textAttachments);
  const knowledgeQuery = [content, textAttachmentBlock].filter(Boolean).join('\n\n');
  const recentThreadMessages = threadId ? getRecentThreadMessages(threadId, MAX_CONTEXT_MESSAGES) : [];
  const userHistory = threadId && userId
    ? getUserHistoryInThread({ threadId, authorId: userId, limit: MAX_USER_HISTORY_MESSAGES })
    : [];

  const identity = getBotIdentity();
  const guildFacts = await gatherGuildFacts(message);

  return {
    identity,
    guildFacts,
    username: message.author.username,
    displayName: message.member?.displayName || message.author.globalName || message.author.username,
    tone: detectConversationTone(content),
    intent: detectPrimaryIntent(content, attachmentContext),
    knowledge: searchKnowledge(knowledgeQuery),
    recentThreadMessages,
    userHistory,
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

function buildFallbackReply(error, userContext) {
  const intent = userContext.intent || 'general-help';
  const displayName = userContext.displayName || userContext.username || 'there';
  const guidance = intent === 'debugging'
    ? 'Share the full script, the exact error line, and what you expected to happen.'
    : 'Send a bit more detail (goal, files, and current output) so I can give a precise fix.';

  return [
    `Hey ${displayName}, I hit a temporary AI backend issue while generating that reply.`,
    `Quick next step: ${guidance}`,
    `Technical note: ${String(error?.message || 'unknown error').slice(0, 240)}`
  ].join('\n');
}

async function generateAssistantReply(messages, userContext) {
  try {
    return await generatePollinationsReply(messages, {
      temperature: 0.55,
      maxTokens: 1800
    });
  } catch (error) {
    console.error('Primary Pollinations request failed:', error);
    try {
      return await generatePollinationsReply(messages, {
        model: 'openai',
        temperature: 0.45,
        maxTokens: 1500,
        maxRetries: 1,
        timeoutMs: 30000
      });
    } catch (secondaryError) {
      console.error('Fallback Pollinations request failed:', secondaryError);
      return buildFallbackReply(secondaryError, userContext);
    }
  }
}

function buildCreatorLine(identity) {
  if (!identity.creatorProfileUrl) {
    return `${identity.creatorName}.`;
  }
  return `${identity.creatorName} (${identity.creatorProfileUrl}).`;
}

function tryGenerateLocalFactReply(userContent, userContext) {
  const text = String(userContent || '').toLowerCase();
  if (!text) {
    return '';
  }

  const identity = userContext.identity || getBotIdentity();
  const guildFacts = userContext.guildFacts || {};

  if (/\b(who made you|who created you|who built you|who owns you)\b/.test(text)) {
    return `I’m ${identity.botName}. I was created by ${buildCreatorLine(identity)}`;
  }

  if (/\bwho owns this server\b|\bserver owner\b/.test(text)) {
    if (guildFacts.ownerTag || guildFacts.ownerId) {
      return `This server is owned by ${guildFacts.ownerTag || `user ID ${guildFacts.ownerId}`}.`;
    }
    return 'I can’t resolve the server owner right now.';
  }

  if (/\bhow many (servers|guilds) (are|r) you in\b|\bhow many servers you in\b/.test(text)) {
    return `I’m currently in ${Number(guildFacts.botGuildCount || 0)} server(s).`;
  }

  if (/\bhow many (members|people|users) (are|r) (in this server|here)\b|\bmember count\b/.test(text)) {
    if (Number(guildFacts.memberCount || 0) > 0) {
      return `This server currently has about ${guildFacts.memberCount} member(s).`;
    }
    return 'I can’t read the member count right now.';
  }

  return '';
}

async function generateAssistantReplyWithTools(messages, userContext) {
  const first = await generateAssistantReply(messages, userContext);
  const toolRequest = parseApiToolRequest(first);
  if (!toolRequest) {
    return first;
  }

  try {
    const toolResult = await runApiTool(toolRequest);
    const followupMessages = [
      ...messages,
      {
        role: 'assistant',
        content: `Tool call acknowledged: ${first}`
      },
      {
        role: 'user',
        content: `${toolResult.promptBlock}\n\nUse these live values to answer the user request clearly.`
      }
    ];
    return await generateAssistantReply(followupMessages, userContext);
  } catch (error) {
    console.error('API tool execution failed:', error);
    return [
      `I couldn't execute that API request right now.`,
      `Reason: ${String(error?.message || 'unknown error').slice(0, 220)}`,
      'Try again with a public HTTPS endpoint and explicit method/url.'
    ].join('\n');
  }
}

async function enrichPromptWithDirectApiTool(userContent) {
  const request = parseApiToolRequest(userContent);
  if (!request) {
    return {
      promptText: userContent,
      toolData: null
    };
  }

  try {
    const toolResult = await runApiTool(request);
    return {
      promptText: `${userContent}\n\n${toolResult.promptBlock}\n\nUse the live API values above in your answer.`,
      toolData: toolResult.raw
    };
  } catch (error) {
    return {
      promptText: `${userContent}\n\nLive API lookup failed: ${String(error?.message || 'unknown error')}`,
      toolData: null
    };
  }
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
    const enrichedInitial = await enrichPromptWithDirectApiTool(initialPrompt);
    const userContext = await buildUserContext(message, attachmentContext, {
      threadId: thread.id
    });
    const stopTyping = startTypingLoop(thread);

    try {
      const localReply = tryGenerateLocalFactReply(initialPrompt, userContext);
      const response = localReply || await generateAssistantReplyWithTools([
        {
          role: 'system',
          content: buildSystemPrompt(userContext)
        },
        {
          role: 'user',
          content: buildUserMessageParts(enrichedInitial.promptText, attachmentContext)
        }
      ], userContext);

      const sessionMemory = trimMemory([
        { role: 'user', content: enrichedInitial.promptText },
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
        content: [enrichedInitial.promptText, buildAttachmentTextBlock(attachmentContext.textAttachments)].filter(Boolean).join('\n\n'),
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
    const enrichedUserPrompt = await enrichPromptWithDirectApiTool(userContent || 'Analyze the attached files or screenshot.');
    const attachmentContext = await collectAttachmentContext(message);
    const hasContent = userContent || attachmentContext.imageAttachments.length > 0 || attachmentContext.textAttachments.length > 0;
    if (!hasContent) {
      return false;
    }

    await recordUserMessage(message);
    const userContext = await buildUserContext(message, attachmentContext, {
      threadId: message.channel.id
    });
    const stopTyping = startTypingLoop(message.channel);

    try {
      const localReply = tryGenerateLocalFactReply(userContent, userContext);
      const response = localReply || await generateAssistantReplyWithTools(
        toPollinationsMessages(
          session.memory,
          enrichedUserPrompt.promptText,
          userContext,
          attachmentContext
        ),
        userContext
      );

      const nextMemory = trimMemory([
        ...session.memory,
        {
          role: 'user',
          content: [enrichedUserPrompt.promptText, buildAttachmentTextBlock(attachmentContext.textAttachments)].filter(Boolean).join('\n\n') || '[attachment-only message]'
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
