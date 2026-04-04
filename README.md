# ProgrammerBot

Production Discord bot built with `discord.js`, MySQL state, Pollinations AI replies, and GitHub update announcements.

## Core Features

- Multi-server guild tracking and thread session memory in MySQL
- Mention-to-thread workflow with AI replies inside tracked threads
- Screenshot and script attachment context for code support
- File-first code output (bot sends fixed scripts as attachments)
- GitHub PR, issue, and commit announcements with generated pixel-art images
- Optional webhook-triggered sync for near real-time update posts
- PM2 + WebSSH control scripts for easy server operations

## Requirements

- Node.js 20+
- MySQL 8+ (or compatible)
- PM2 on production host
- Pollinations API key

## Quick Start

1. Copy `.env.example` to `.env`.
2. Fill required values (`DISCORD_TOKEN`, MySQL vars, Pollinations vars).
3. Install and deploy commands:

```bash
npm install
npm run deploy
```

4. Start locally:

```bash
npm start
```

## Production (WebSSH)

```bash
php /var/www/html/ProgrammerBot/control/install.php
php /var/www/html/ProgrammerBot/control/start.php
php /var/www/html/ProgrammerBot/control/status.php
```

## Environment Variables

Required:

- `DISCORD_TOKEN`
- `DISCORD_CLIENT_ID`
- `MYSQL_HOST`
- `MYSQL_PORT`
- `MYSQL_DATABASE`
- `MYSQL_USER`
- `MYSQL_PASSWORD`
- `POLLINATIONS_API_KEY`
- `POLLINATIONS_TEXT_MODEL`
- `POLLINATIONS_IMAGE_MODEL`

GitHub updates:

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

Webhook mode (optional):

- `GITHUB_WEBHOOK_ENABLED`
- `GITHUB_WEBHOOK_HOST`
- `GITHUB_WEBHOOK_PORT`
- `GITHUB_WEBHOOK_PATH`
- `GITHUB_WEBHOOK_SECRET`

Notes:

- Leave `DISCORD_GUILD_ID` empty for global slash command deploys.
- Set `GITHUB_WEBHOOK_ENABLED=true` only after firewall and webhook config are ready.

## Project Structure

- `src/index.js` - runtime entry
- `src/commands/` - slash commands
- `src/services/databaseService.js` - DB schema and persistence
- `src/services/threadAiService.js` - AI thread orchestration
- `src/services/attachmentService.js` - attachment parsing and code extraction
- `src/services/pollinationsService.js` - Pollinations text/image client
- `src/services/githubService.js` - GitHub API access
- `src/services/prUpdateService.js` - announcement content + image generation + sync logic
- `src/services/githubWebhookServer.js` - webhook listener for instant sync
- `control/` - PM2 and deploy helper scripts

## Operations

- Command cheat sheet: [CHEATSHEET.md](./CHEATSHEET.md)
- Webhook setup: [WEBHOOK_SETUP.md](./WEBHOOK_SETUP.md)
- Contribution guide: [CONTRIBUTING.md](./CONTRIBUTING.md)

## License

MIT
