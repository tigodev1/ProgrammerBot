require('dotenv').config();

const { REST, Routes } = require('discord.js');
const command = require('../src/commands/pong');

const token = process.env.DISCORD_TOKEN;
const clientId = process.env.DISCORD_CLIENT_ID;
const guildId = process.env.DISCORD_GUILD_ID;

if (!token || !clientId) {
  console.error('DISCORD_TOKEN and DISCORD_CLIENT_ID are required in .env for command deployment.');
  process.exit(1);
}

const commands = [command.data.toJSON()];
const rest = new REST({ version: '10' }).setToken(token);
const route = guildId
  ? Routes.applicationGuildCommands(clientId, guildId)
  : Routes.applicationCommands(clientId);

(async () => {
  try {
    console.log(`Deploying ${commands.length} command(s)...`);
    await rest.put(route, { body: commands });
    console.log(guildId
      ? `Successfully deployed commands to guild ${guildId}.`
      : 'Successfully deployed commands globally.');
  } catch (error) {
    console.error('Failed to deploy commands:', error);
    process.exit(1);
  }
})();
