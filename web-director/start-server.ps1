param([switch]$Stop, [int]$Port = 3000)

$root = Split-Path -Parent $PSScriptRoot
$entry = Join-Path $PSScriptRoot 'server\src\index.js'
$outLog = Join-Path $PSScriptRoot 'server.log'
$errLog = Join-Path $PSScriptRoot 'server.err.log'
$url = "http://127.0.0.1:$Port/api/health"

if ($Stop) {
    $conn = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue
    foreach ($c in $conn) {
        $proc = Get-Process -Id $c.OwningProcess -ErrorAction SilentlyContinue
        if ($proc -and $proc.ProcessName -eq 'node') {
            Stop-Process -Id $proc.Id -Force
            "stopped node PID $($proc.Id)"
        }
    }
    exit 0
}

try {
    $h = Invoke-RestMethod $url -TimeoutSec 2 -ErrorAction Stop
    "already running: $url (ok=$($h.ok), tables=$($h.tables))"
    exit 0
} catch {}

$node = (Get-Command node -ErrorAction Stop).Source
$p = Start-Process -FilePath $node -ArgumentList $entry -WorkingDirectory $root `
    -RedirectStandardOutput $outLog -RedirectStandardError $errLog -WindowStyle Hidden -PassThru
for ($i = 0; $i -lt 20; $i++) {
    Start-Sleep -Milliseconds 300
    try {
        $h = Invoke-RestMethod $url -TimeoutSec 2 -ErrorAction Stop
        "started detached PID=$($p.Id): $url (ok=$($h.ok), tables=$($h.tables))"
        exit 0
    } catch {}
}
"start failed, see $errLog"
exit 1
