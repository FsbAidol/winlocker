<?php
declare(strict_types=1);

// Allows `php -S localhost:8000` to open the project at `/` as well as
// `/index.html`; the game itself remains a static ES-module frontend.
header('Content-Type: text/html; charset=utf-8');
readfile(__DIR__ . '/index.html');
