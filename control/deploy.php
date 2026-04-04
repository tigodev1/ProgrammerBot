<?php

declare(strict_types=1);

require __DIR__ . '/common.php';
exit(runStep('Deploy slash commands', 'npm run deploy'));
