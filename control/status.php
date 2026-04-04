<?php

declare(strict_types=1);

require __DIR__ . '/common.php';

$first = runStep('PM2 status', 'pm2 status programmer-bot');
$second = runStep('Recent logs', 'pm2 logs programmer-bot --lines 30 --nostream');

exit($first !== 0 ? $first : $second);
