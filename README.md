# ProgrammerBot

Professional multi-server Discord bot built with `discord.js`, MySQL-backed state, and Pollinations-powered AI thread replies.

## Features

- Global or guild-scoped slash command deployment
- Multi-server guild tracking in MySQL
- AI conversation threads with per-thread memory
- Screenshot-aware support flow for error diagnosis
- Script/file attachment ingestion for code fixes
- File-first code responses for repaired scripts
- Lightweight knowledge notes and thread logs on disk
- PM2 + WebSSH control scripts for deployment on Webdock

## Stack

- Node.js 20+
- `discord.js`
- `mysql2`
- Pollinations text generation API
- PM2
- PHP control scripts for WebSSH workflows

## Project Structure

- `src/index.js` - Discord runtime entrypoint
- `src/commands/` - Slash commands
- `src/services/databaseService.js` - MySQL schema and persistence
- `src/services/threadAiService.js` - AI thread orchestration
- `src/services/pollinationsService.js` - Pollinations API client
- `src/services/attachmentService.js` - Attachment and code file parsing
- `src/services/knowledgeService.js` - File-based notes and retrieval helpers
- `src/services/publicStatsService.js` - Public runtime snapshot writer
- `scripts/deploy-commands.js` - Slash command deployment
- `control/` - WebSSH helper scripts for install/start/restart/status

## Environment

Copy `.env.example` to `.env` and fill in:

- `DISCORD_TOKEN`
- `DISCORD_CLIENT_ID`
- `DISCORD_GUILD_ID`
- `MYSQL_HOST`
- `MYSQL_PORT`
- `MYSQL_DATABASE`
- `MYSQL_USER`
- `MYSQL_PASSWORD`
- `POLLINATIONS_API_KEY`
- `POLLINATIONS_TEXT_MODEL`

`DISCORD_GUILD_ID` can be left blank for global deployment.

## Local Setup

```bash
npm install
npm run deploy
npm start
```

## Production Setup

```bash
php /var/www/html/ProgrammerBot/control/install.php
php /var/www/html/ProgrammerBot/control/start.php
php /var/www/html/ProgrammerBot/control/status.php
```

## Data Storage

MySQL tables:

- `programmer_bot_guilds`
- `programmer_bot_threads`

Disk data:

- `data/knowledge/issues`
- `data/knowledge/threads`
- `data/public-dashboard.json`

## AI Behavior

- Mentioning the bot in a normal guild channel opens a thread
- The bot replies in-thread using Pollinations
- New messages in tracked threads continue the conversation with memory
- Screenshot attachments can be analyzed for likely errors
- Script attachments can be read and improved
- Code is prioritized into attached files instead of being dumped inline when appropriate

## Operations

See [CHEATSHEET.md](./CHEATSHEET.md) for WebSSH commands.

## License

MIT
