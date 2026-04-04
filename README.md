# ProgrammerBot

Professional multi-server Discord bot built with `discord.js`, MySQL-backed state, and Pollinations-powered AI thread replies.

Webhook test marker: this line confirms GitHub push events are flowing.

This repository is the canonical source for live ProgrammerBot updates.

README update marker: keeping webhook announcement tests easy to verify.

## Features

- Global or guild-scoped slash command deployment
- Multi-server guild tracking in MySQL
- AI conversation threads with per-thread memory
- Screenshot-aware support flow for error diagnosis
- Script/file attachment ingestion for code fixes
- File-first code responses for repaired scripts
- Lightweight knowledge notes and thread logs on disk
- GitHub PR update watcher with AI summaries and themed PR art
- GitHub issue update watcher with AI summaries and themed issue art
- GitHub commit watcher with AI summaries and themed commit art
- Optional instant GitHub webhook trigger for near real-time announcements
- PM2 + WebSSH control scripts for deployment on Webdock

## Stack

- Node.js 20+
- `discord.js`
- `mysql2`
- Pollinations text generation API
- Pollinations image generation API
- PM2
- PHP control scripts for WebSSH workflows

## Project Structure

- `src/index.js` - Discord runtime entrypoint
- `src/commands/` - Slash commands
- `src/services/databaseService.js` - MySQL schema and persistence
- `src/services/threadAiService.js` - AI thread orchestration
- `src/services/pollinationsService.js` - Pollinations API client
- `src/services/attachmentService.js` - Attachment and code file parsing
- `src/services/githubService.js` - GitHub API polling helpers
- `src/services/knowledgeService.js` - File-based notes and retrieval helpers
- `src/services/prUpdateService.js` - PR polling, AI analysis, and Discord update posting
  This service also handles issue update announcements.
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
- `GITHUB_TOKEN`
- `GITHUB_REPO_OWNER`
- `GITHUB_REPO_NAME`
- `GITHUB_REPO_BRANCH`
- `PR_UPDATE_CHANNEL_ID`
- `ISSUE_UPDATE_CHANNEL_ID`
- `COMMIT_UPDATE_CHANNEL_ID`
- `PR_UPDATE_AUTHOR_LOGIN`
- `PR_UPDATE_AUTHOR_NAME`
- `PR_UPDATE_POLL_INTERVAL_MS`
- `PR_UPDATE_MAX_PR_FETCH`
- `GITHUB_WEBHOOK_ENABLED`
- `GITHUB_WEBHOOK_PORT`
- `GITHUB_WEBHOOK_PATH`
- `GITHUB_WEBHOOK_SECRET`

`DISCORD_GUILD_ID` can be left blank for global deployment.
`GITHUB_TOKEN` can be left blank for public repos, but adding one gives you better rate limits.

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
- `programmer_bot_pr_updates`
- `programmer_bot_issue_updates`
- `programmer_bot_commit_updates`

Disk data:

- `data/knowledge/issues`
- `data/knowledge/threads`
- `data/generated/pr-updates`
- `data/public-dashboard.json`

## AI Behavior

- Mentioning the bot in a normal guild channel opens a thread
- The bot replies in-thread using Pollinations
- New messages in tracked threads continue the conversation with memory
- Screenshot attachments can be analyzed for likely errors
- Script attachments can be read and improved
- Code is prioritized into attached files instead of being dumped inline when appropriate
- PR updates are polled from GitHub and announced into your configured Discord channel with a cozy-pixel image
- Issue updates can be announced into the same or a separate Discord channel with the same cozy-pixel style
- Commits on the configured branch can be announced into the same or a separate Discord channel with the same cozy-pixel style

## Operations

See [CHEATSHEET.md](./CHEATSHEET.md) for WebSSH commands.
For instant webhook mode, see [WEBHOOK_SETUP.md](./WEBHOOK_SETUP.md).

## License

MIT
