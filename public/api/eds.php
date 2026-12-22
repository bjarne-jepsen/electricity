<?php
declare(strict_types=1);

// Same-origin proxy + file cache for Energi Data Service on Hostinger.
// Strictly whitelisted to the three read-only datasets used by Strømoverblik.

header('Content-Type: application/json; charset=utf-8');

$allowedDatasets = [
    'DayAheadPrices' => 900,      // 15 min cache
    'Elspotprices' => 86400,      // 24h cache (historical only)
    'DatahubPricelist' => 43200,  // 12h cache
];

$dataset = isset($_GET['dataset']) ? (string) $_GET['dataset'] : '';
if (!isset($allowedDatasets[$dataset])) {
    http_response_code(400);
    echo json_encode(['error' => 'Unsupported dataset']);
    exit;
}

$params = $_GET;
unset($params['dataset']);
ksort($params);

$queryString = http_build_query($params, '', '&', PHP_QUERY_RFC3986);
$upstreamUrl = 'https://api.energidataservice.dk/dataset/' . rawurlencode($dataset)
    . ($queryString !== '' ? '?' . $queryString : '');

$ttl = $allowedDatasets[$dataset];
$cacheDir = rtrim(sys_get_temp_dir(), DIRECTORY_SEPARATOR) . DIRECTORY_SEPARATOR . 'stromoverblik_eds_cache';
if (!is_dir($cacheDir)) {
    @mkdir($cacheDir, 0755, true);
}

$cacheFile = $cacheDir . DIRECTORY_SEPARATOR . hash('sha256', $upstreamUrl) . '.json';
if (is_file($cacheFile) && (time() - filemtime($cacheFile)) < $ttl) {
    header('X-Cache: HIT');
    readfile($cacheFile);
    exit;
}

$ch = curl_init($upstreamUrl);
curl_setopt_array($ch, [
    CURLOPT_RETURNTRANSFER => true,
    CURLOPT_FOLLOWLOCATION => true,
    CURLOPT_TIMEOUT => 15,
    CURLOPT_USERAGENT => 'Stromoverblik-PWA/1.0',
]);
$body = curl_exec($ch);
$httpCode = (int) curl_getinfo($ch, CURLINFO_HTTP_CODE);
$curlErr = curl_error($ch);
curl_close($ch);

if ($body === false) {
    http_response_code(502);
    echo json_encode(['error' => 'Upstream request failed', 'detail' => $curlErr]);
    exit;
}

if ($httpCode === 200) {
    @file_put_contents($cacheFile, $body, LOCK_EX);
    header('X-Cache: MISS');
    echo $body;
    exit;
}

// On 429/5xx, serve stale cache if available rather than failing the UI
if (is_file($cacheFile)) {
    header('X-Cache: STALE');
    readfile($cacheFile);
    exit;
}

http_response_code($httpCode > 0 ? $httpCode : 502);
echo $body;
