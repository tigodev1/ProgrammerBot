require('dotenv').config();

const {
  ActivityType,
  ChannelType,
  Client,
  Collection,
  Events,
  GatewayIntentBits,
  MessageFlags,
  PermissionFlagsBits
} = require('discord.js');
const pongCommand = require('./commands/pong');
const { markGuildLeft, syncClientGuilds, upsertGuild } = require('./services/databaseService');
const { startGithubWebhookServer } = require('./services/githubWebhookServer');
const { startPrUpdateService } = require('./services/prUpdateService');
const { startPublicStatsService, writePublicStatsSnapshot } = require('./services/publicStatsService');
const {
  handleMentionThreadStart,
  handleThreadConversationMessage,
  handleThreadDeleted
} = require('./services/threadAiService');

const token = process.env.DISCORD_TOKEN;

if (!token) {
  console.error('DISCORD_TOKEN is required in .env.');
  process.exit(1);
}

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent
  ]
});

process.on('unhandledRejection', (reason) => {
  console.error('Unhandled promise rejection:', reason);
});

process.on('uncaughtException', (error) => {
  console.error('Uncaught exception:', error);
});

client.commands = new Collection();
client.commands.set(pongCommand.data.name, pongCommand);

client.once(Events.ClientReady, async (readyClient) => {
  console.log(`ProgrammerBot logged in as ${readyClient.user.tag}`);
  readyClient.user.setPresence({
    status: 'idle',
    activities: [
      {
        name: 'for mentions',
        type: ActivityType.Watching
      }
    ]
  });

  try {
    await syncClientGuilds(readyClient);
    startPublicStatsService(readyClient);
    startPrUpdateService(readyClient);
    startGithubWebhookServer(readyClient);
    writePublicStatsSnapshot(readyClient, 'ready');
    console.log(`Tracked ${readyClient.guilds.cache.size} guild(s) in MySQL.`);
  } catch (error) {
    console.error('Failed to initialize guild tracking:', error);
  }
});

client.on(Events.InteractionCreate, async (interaction) => {
  if (!interaction.isChatInputCommand()) {
    return;
  }

  const command = client.commands.get(interaction.commandName);
  if (!command) {
    return;
  }

  try {
    await command.execute(interaction);
  } catch (error) {
    console.error(`Failed to execute /${interaction.commandName}:`, error);

    if (interaction.replied || interaction.deferred) {
      await interaction.followUp({
        content: 'There was an error while running this command.',
        flags: MessageFlags.Ephemeral
      }).catch(() => {});
      return;
    }

    await interaction.reply({
      content: 'There was an error while running this command.',
      flags: MessageFlags.Ephemeral
    }).catch(() => {});
  }
});

client.on(Events.MessageCreate, async (message) => {
  if (!client.user) {
    return;
  }

  if (message.author.bot || !message.guild) {
    return;
  }

  if (message.channel.isThread()) {
    try {
      const handled = await handleThreadConversationMessage(message);
      if (handled) {
        console.log(`Replied in tracked thread ${message.channel.id} to message ${message.id}.`);
      }
    } catch (error) {
      console.error(`Failed to handle thread reply for message ${message.id}:`, error);
      await message.reply('I hit an error while generating a reply.').catch(() => {});
    }
    return;
  }

  if (!message.mentions.users.has(client.user.id)) {
    return;
  }

  if (
    message.channel.type !== ChannelType.GuildText &&
    message.channel.type !== ChannelType.GuildAnnouncement
  ) {
    console.log(`Mention ignored for unsupported channel type ${message.channel.type} on message ${message.id}.`);
    return;
  }

  if (message.hasThread) {
    console.log(`Mention ignored because message ${message.id} already has a thread.`);
    return;
  }

  try {
    const me = message.guild.members.me || await message.guild.members.fetchMe();
    const permissions = message.channel.permissionsFor(me);

    if (!permissions) {
      console.error(`Could not resolve permissions in channel ${message.channel.id} for message ${message.id}.`);
      return;
    }

    const requiredPermissions = [
      PermissionFlagsBits.ViewChannel,
      PermissionFlagsBits.SendMessagesInThreads,
      PermissionFlagsBits.CreatePublicThreads
    ];
    const missingPermissions = requiredPermissions.filter((permission) => !permissions.has(permission));

    if (missingPermissions.length > 0) {
      console.error(
        `Cannot create thread for message ${message.id}. Missing permissions: ${missingPermissions.join(', ')}`
      );
      return;
    }

    const thread = await handleMentionThreadStart(message, client);
    console.log(`Created thread ${thread.id} from message ${message.id}.`);
  } catch (error) {
    console.error(`Failed to create thread for message ${message.id}:`, error);
  }
});

client.on(Events.GuildCreate, async (guild) => {
  try {
    await upsertGuild(guild);
    writePublicStatsSnapshot(client, 'guildCreate');
    console.log(`Joined guild ${guild.id} (${guild.name}).`);
  } catch (error) {
    console.error(`Failed to track joined guild ${guild.id}:`, error);
  }
});

client.on(Events.GuildDelete, async (guild) => {
  try {
    await markGuildLeft(guild.id);
    writePublicStatsSnapshot(client, 'guildDelete');
    console.log(`Marked guild ${guild.id} as inactive.`);
  } catch (error) {
    console.error(`Failed to track removed guild ${guild.id}:`, error);
  }
});

client.on(Events.GuildUpdate, async (_, newGuild) => {
  try {
    await upsertGuild(newGuild);
    writePublicStatsSnapshot(client, 'guildUpdate');
  } catch (error) {
    console.error(`Failed to refresh guild ${newGuild.id}:`, error);
  }
});

client.on(Events.ThreadDelete, async (thread) => {
  try {
    await handleThreadDeleted(thread.id);
  } catch (error) {
    console.error(`Failed to mark thread ${thread.id} inactive:`, error);
  }
});

client.login(token).catch((error) => {
  console.error('Failed to log in:', error);
  process.exit(1);
});
