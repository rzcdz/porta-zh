$ErrorActionPreference = 'SilentlyContinue'

$portaDir = $PSScriptRoot
$envFile = Join-Path $portaDir '.env'
$portaHost = '127.0.0.1'
$portaPort = 3170

if (Test-Path $envFile) {
    foreach ($rawLine in (Get-Content -Path $envFile -Encoding UTF8)) {
        $line = $rawLine.Trim()
        if (-not $line -or $line.StartsWith('#')) { continue }

        $sep = $line.IndexOf('=')
        if ($sep -lt 1) { continue }

        $key = $line.Substring(0, $sep).Trim()
        $val = $line.Substring($sep + 1).Trim()

        # Strip inline # comments outside quotes
        $quote = $null
        $stripped = $val
        for ($i = 0; $i -lt $val.Length; $i++) {
            $ch = $val[$i]
            if ($ch -eq '\' -and $quote -eq '"') { $i++; continue }
            if (($ch -eq '"' -or $ch -eq "'") -and (-not $quote -or $quote -eq $ch)) {
                $quote = if ($quote) { $null } else { $ch }
                continue
            }
            if ($ch -eq '#' -and -not $quote -and ($i -eq 0 -or [char]::IsWhiteSpace($val[$i - 1]))) {
                $stripped = $val.Substring(0, $i).TrimEnd()
                break
            }
        }

        if (($stripped.StartsWith('"') -and $stripped.EndsWith('"')) -or ($stripped.StartsWith("'") -and $stripped.EndsWith("'"))) {
            if ($stripped.Length -ge 2) {
                $stripped = $stripped.Substring(1, $stripped.Length - 2)
            }
        }

        if ($key -eq 'PORTA_HOST' -and $stripped) {
            $portaHost = $stripped
        } elseif ($key -eq 'PORTA_PORT' -and $stripped -match '^\d+$') {
            $portaPort = [int]$stripped
        }
    }
}

$probeHost = if ($portaHost -in @('0.0.0.0', '::', '[::]')) { '127.0.0.1' } else { $portaHost }
$isListening = $false
$client = New-Object System.Net.Sockets.TcpClient
try {
    $task = $client.ConnectAsync($probeHost, $portaPort)
    if ($task.Wait(300) -and $client.Connected) {
        $isListening = $true
    }
} catch {
    $isListening = $false
} finally {
    $client.Dispose()
}

if (-not $isListening) {
    $nodeExe = (Get-Command node -ErrorAction SilentlyContinue).Source
    if (-not $nodeExe) {
        $nodeExe = Join-Path $env:ProgramFiles 'nodejs\node.exe'
    }
    Start-Process -FilePath $nodeExe -ArgumentList 'scripts/dev.mjs' -WorkingDirectory $portaDir -WindowStyle Hidden
}

$agyDir = Join-Path $env:LOCALAPPDATA 'Programs\antigravity'
$agyExe = Join-Path $agyDir 'Antigravity.exe'

$launchArgs = @($args)
if (-not ($launchArgs -match '^--remote-debugging-port(=|$)')) {
    $launchArgs += '--remote-debugging-port=0'
}
if (-not ($launchArgs -match '^--remote-debugging-address(=|$)')) {
    $launchArgs += '--remote-debugging-address=127.0.0.1'
}

Start-Process -FilePath $agyExe -ArgumentList $launchArgs -WorkingDirectory $agyDir
