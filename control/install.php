<?php

declare(strict_types=1);

require __DIR__ . '/common.php';

$steps = [
    ['Install npm packages', 'npm install'],
    ['Install PM2 globally', 'npm install -g pm2'],
    ['Deploy slash commands', 'npm run deploy'],
];

foreach ($steps as [$title, $command]) {
    $exitCode = runStep($title, $command);
    if ($exitCode !== 0) {
        exit($exitCode);
    }
}

echo "\nInstall workflow completed.\n";
