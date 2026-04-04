# ProgrammerBot Cheat Sheet

## Paths

- Bot folder: `/var/www/html/ProgrammerBot`
- Control scripts: `/var/www/html/ProgrammerBot/control`

## Full Refresh

```bash
cd /var/www/html/ProgrammerBot && pm2 flush programmer-bot && (pm2 delete programmer-bot 2>/dev/null || true) && npm install && npm run deploy && php /var/www/html/ProgrammerBot/control/start.php && php /var/www/html/ProgrammerBot/control/status.php
```

## Restart

```bash
php /var/www/html/ProgrammerBot/control/restart.php
php /var/www/html/ProgrammerBot/control/status.php
```

## Logs

```bash
pm2 logs programmer-bot --lines 100 --nostream
```

## Fix Permissions

```bash
sudo chown -R $(whoami):www-data /var/www/html/ProgrammerBot
sudo chmod -R 775 /var/www/html/ProgrammerBot
```
