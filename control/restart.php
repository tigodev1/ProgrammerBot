<?php

declare(strict_types=1);

require __DIR__ . '/common.php';
exit(runStep('Restart bot with PM2', 'pm2 restart programmer-bot'));
