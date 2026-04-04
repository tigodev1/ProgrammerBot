<?php

declare(strict_types=1);

require __DIR__ . '/common.php';
exit(runStep('Stop bot with PM2', 'pm2 stop programmer-bot'));
