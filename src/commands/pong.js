const { MessageFlags, SlashCommandBuilder } = require('discord.js');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('pong')
    .setDescription('Replies with pong.'),

  async execute(interaction) {
    await interaction.reply({
      content: `Pong! Serving ${interaction.client.guilds.cache.size} server(s).`,
      flags: MessageFlags.Ephemeral
    });
  }
};
