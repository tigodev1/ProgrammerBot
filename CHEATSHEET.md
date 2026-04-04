# ProgrammerBot Cheat Sheet

## Paths

- Bot root: `/var/www/html/ProgrammerBot`
- Control scripts: `/var/www/html/ProgrammerBot/control`

## Install Or Recover

```bash
cd /var/www/html/ProgrammerBot && npm install && npm run deploy && php /var/www/html/ProgrammerBot/control/start.php && php /var/www/html/ProgrammerBot/control/status.php
```

## Restart With Fresh Env

```bash
cd /var/www/html/ProgrammerBot && php /var/www/html/ProgrammerBot/control/stop.php && php /var/www/html/ProgrammerBot/control/start.php && php /var/www/html/ProgrammerBot/control/status.php
```

## Full Refresh (Clear PM2 Logs + Reinstall + Restart)

```bash
cd /var/www/html/ProgrammerBot && pm2 flush programmer-bot && (pm2 delete programmer-bot 2>/dev/null || true) && npm install && npm run deploy && php /var/www/html/ProgrammerBot/control/start.php && php /var/www/html/ProgrammerBot/control/status.php
```

## Pull Latest From GitHub + Restart

```bash
cd /var/www/html/ProgrammerBot && git pull origin main && npm install && php /var/www/html/ProgrammerBot/control/restart.php && php /var/www/html/ProgrammerBot/control/status.php
```

## Logs

```bash
pm2 logs programmer-bot --lines 120 --nostream
```

## Webhook Health Check

```bash
curl -i http://127.0.0.1:8787/healthz
```

## Permission Fix

```bash
sudo chown -R $(whoami):www-data /var/www/html/ProgrammerBot && sudo find /var/www/html/ProgrammerBot -type d -exec chmod 775 {} \; && sudo find /var/www/html/ProgrammerBot -type f -exec chmod 664 {} \;
```
