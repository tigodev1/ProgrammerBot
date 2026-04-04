<?php

declare(strict_types=1);

if (PHP_SAPI !== 'cli') {
    http_response_code(403);
    echo "This script is CLI-only. Run it from WebSSH.\n";
    exit(1);
}

$projectRoot = realpath(__DIR__ . '/..');

if ($projectRoot === false) {
    fwrite(STDERR, "Bot project directory was not found.\n");
    exit(1);
}

chdir($projectRoot);

function runStep(string $title, string $command): int
{
    echo "\n=== {$title} ===\n";
    passthru($command . ' 2>&1', $exitCode);
    echo "Exit code: {$exitCode}\n";

    return $exitCode;
}
