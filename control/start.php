<?php

declare(strict_types=1);

require __DIR__ . '/common.php';
exit(runStep('Start bot with PM2', 'pm2 start ecosystem.config.cjs --only programmer-bot'));
