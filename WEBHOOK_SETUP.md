# GitHub Webhook Setup (Instant Announcements)

This bot can announce updates instantly using GitHub webhooks.

## 1. Configure `.env`

In `ProgrammerBot/.env`, set:

```env
GITHUB_WEBHOOK_ENABLED=true
GITHUB_WEBHOOK_PORT=8787
GITHUB_WEBHOOK_PATH=/github/webhook
GITHUB_WEBHOOK_SECRET=replace_with_long_random_secret
```

Keep your existing GitHub settings too:

```env
GITHUB_TOKEN=...
GITHUB_REPO_OWNER=tigodev1
GITHUB_REPO_NAME=ProgrammerBot
GITHUB_REPO_BRANCH=main
```

## 2. Open firewall / reverse proxy

Your GitHub webhook must be able to reach:

`http://YOUR_SERVER_IP:8787/github/webhook`

If you use nginx/apache reverse proxy, route a public path to `localhost:8787`.

## 3. Add webhook in GitHub

Repository: `tigodev1/ProgrammerBot`

1. `Settings` -> `Webhooks` -> `Add webhook`
2. Payload URL: `http://YOUR_SERVER_IP:8787/github/webhook`
3. Content type: `application/json`
4. Secret: same value as `GITHUB_WEBHOOK_SECRET`
5. Events: `Let me select individual events`
6. Enable:
   - `Pushes`
   - `Pull requests`
   - `Issues`
   - `Issue comments`
   - `Pull request reviews`
   - `Pull request review comments`
7. Save webhook

## 4. Deploy/restart bot

```bash
cd /var/www/html/ProgrammerBot
npm install
php /var/www/html/ProgrammerBot/control/restart.php
php /var/www/html/ProgrammerBot/control/status.php
```

## 5. Verify

Check logs:

```bash
pm2 logs programmer-bot --lines 100 --nostream
```

Expected line:

`GitHub webhook server listening on port 8787/github/webhook`

Then click `Redeliver` in GitHub webhook deliveries.  
You should see a Discord update posted almost immediately.
