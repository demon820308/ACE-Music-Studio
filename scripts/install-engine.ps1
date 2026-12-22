<#
.SYNOPSIS
  Download and verify the official ACE-Music CLI binary (acemusic.exe) with:
  - Real-time progress bar, download speed (MB/s), and ETA
  - HTTP Range breakpoint resume (survives accidental window close)
  - Authoritative SHA-256 verification and automatic China mirror fallback
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)]
    [string]$InstallDir,
    [string]$CacheDir
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

if ($env:PROCESSOR_ARCHITECTURE -ne "AMD64") {
    throw "Unsupported Windows architecture: $($env:PROCESSOR_ARCHITECTURE). Prebuilt acemusic.exe requires x64 (AMD64)."
}

$repo = "ACE-Music/ACE-Music-V1-Flash"
$engineVersion = "v0.3.3"
$asset = "acemusic-windows-amd64.zip"
$officialBase = "https://github.com/$repo/releases/download/$engineVersion"

# Build ordered candidate list: explicit user override -> official -> verified public mirrors
$candidates = [System.Collections.Generic.List[string]]::new()
if ($env:ACEMUSIC_RELEASE_BASE_URL) {
    $candidates.Add($env:ACEMUSIC_RELEASE_BASE_URL.TrimEnd("/"))
} elseif ($env:GITHUB_MIRROR) {
    $candidates.Add("$($env:GITHUB_MIRROR.TrimEnd('/'))/$officialBase")
}
if (-not $candidates.Contains($officialBase)) {
    $candidates.Add($officialBase)
}
foreach ($m in @("https://gh-proxy.com", "https://v6.gh-proxy.org", "https://ghfast.top")) {
    $url = "$m/$officialBase"
    if (-not $candidates.Contains($url)) {
        $candidates.Add($url)
    }
}

New-Item -ItemType Directory -Force -Path $InstallDir | Out-Null
$InstallDir = (Resolve-Path -LiteralPath $InstallDir).ProviderPath

if (-not $CacheDir) {
    $CacheDir = Join-Path (Split-Path -Parent $InstallDir) "tmp"
}
New-Item -ItemType Directory -Force -Path $CacheDir | Out-Null
$CacheDir = (Resolve-Path -LiteralPath $CacheDir).ProviderPath

$partPath = Join-Path $CacheDir "$asset.part"
$shaPath = Join-Path $CacheDir "$asset.sha256"
$extractDir = Join-Path $CacheDir ("extract-" + [IO.Path]::GetRandomFileName())

[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
$ProgressPreference = "SilentlyContinue"

function Format-Eta([double]$Seconds) {
    if ($Seconds -lt 0 -or [double]::IsInfinity($Seconds) -or [double]::IsNaN($Seconds)) { return "--" }
    $s = [int][math]::Ceiling($Seconds)
    if ($s -ge 3600) { return ("{0}h{1:D2}m" -f [int]($s / 3600), [int](($s % 3600) / 60)) }
    if ($s -ge 60) { return ("{0}m{1:D2}s" -f [int]($s / 60), ($s % 60)) }
    return ("{0}s" -f $s)
}

function Invoke-ResumableDownload([string]$Url, [string]$OutFile, [string]$ExpectedSha) {
    $existing = if (Test-Path -LiteralPath $OutFile) { (Get-Item -LiteralPath $OutFile).Length } else { 0L }

    # If a previous interrupted file is already complete and matches SHA-256, reuse it directly.
    if ($existing -gt 0) {
        $curHash = (Get-FileHash -LiteralPath $OutFile -Algorithm SHA256).Hash.ToLowerInvariant()
        if ($curHash -eq $ExpectedSha) {
            Write-Host "[ACE-Music] 检测到已下载完成的缓存文件且 SHA-256 校验通过，直接复用。" -ForegroundColor Green
            return
        }
        Write-Host ("[ACE-Music] 检测到上次未完成下载（已下载 {0:N2} MB），正在尝试断点续传..." -f ($existing / 1MB)) -ForegroundColor Cyan
    }

    $req = [System.Net.HttpWebRequest]::Create($Url)
    $req.Method = "GET"
    $req.Timeout = 20000
    $req.ReadWriteTimeout = 30000
    $req.AllowAutoRedirect = $true
    $req.UserAgent = "ACE-Music-Studio-Installer/1.0"
    if ($existing -gt 0) {
        $req.AddRange($existing)
    }

    $resp = $null
    try {
        $resp = $req.GetResponse()
    } catch [System.Net.WebException] {
        if ($_.Exception.Response -and ([int]$_.Exception.Response.StatusCode -eq 416)) {
            # Server rejected range (e.g. remote file changed size) -> restart cleanly from 0.
            Remove-Item -LiteralPath $OutFile -Force -ErrorAction SilentlyContinue
            Invoke-ResumableDownload -Url $Url -OutFile $OutFile -ExpectedSha $ExpectedSha
            return
        }
        throw
    }

    $fileMode = [IO.FileMode]::Create
    $offset = 0L
    $totalBytes = $resp.ContentLength
    if ([int]$resp.StatusCode -eq 206 -and $existing -gt 0) {
        $fileMode = [IO.FileMode]::Append
        $offset = $existing
        if ($totalBytes -gt 0) { $totalBytes = $existing + $totalBytes }
    } else {
        $existing = 0L
    }

    $inStream = $resp.GetResponseStream()
    $outStream = [IO.File]::Open($OutFile, $fileMode, [IO.FileAccess]::Write, [IO.FileShare]::None)
    $buffer = New-Object byte[] 65536
    $sw = [System.Diagnostics.Stopwatch]::StartNew()
    $sessionBytes = 0L
    $lastDrawMs = -200L

    try {
        while (($read = $inStream.Read($buffer, 0, $buffer.Length)) -gt 0) {
            $outStream.Write($buffer, 0, $read)
            $sessionBytes += $read
            $downloaded = $offset + $sessionBytes
            $nowMs = $sw.ElapsedMilliseconds

            if (($nowMs - $lastDrawMs) -ge 150) {
                $lastDrawMs = $nowMs
                $elapsedSec = [math]::Max($nowMs / 1000.0, 0.05)
                $bps = $sessionBytes / $elapsedSec
                $mbs = $bps / 1MB
                if ($totalBytes -gt 0) {
                    $pct = [math]::Min(100.0, ($downloaded * 100.0) / $totalBytes)
                    $filled = [int][math]::Floor($pct / 5)
                    $bar = ("#" * $filled) + ("-" * (20 - $filled))
                    $eta = if ($bps -gt 0) { Format-Eta (($totalBytes - $downloaded) / $bps) } else { "--" }
                    $line = ("`r  [{0}] {1,5:N1}% | {2,6:N2}/{3,6:N2} MB | {4,5:N2} MB/s | 剩余 {5}   " -f $bar, $pct, ($downloaded / 1MB), ($totalBytes / 1MB), $mbs, $eta)
                    try { $Host.UI.RawUI.WindowTitle = ("Ace-Music-Studio [总进度 15%] 下载引擎 {0:N0}% ({1:N2} MB/s)" -f $pct, $mbs) } catch {}
                } else {
                    $line = ("`r  已下载 {0,6:N2} MB | {1,5:N2} MB/s   " -f ($downloaded / 1MB), $mbs)
                }
                Write-Host -NoNewline $line
            }
        }
        $downloaded = $offset + $sessionBytes
        $elapsedSec = [math]::Max($sw.ElapsedMilliseconds / 1000.0, 0.05)
        $mbs = ($sessionBytes / $elapsedSec) / 1MB
        if ($totalBytes -gt 0) {
            Write-Host ("`r  [####################] 100.0% | {0,6:N2}/{1,6:N2} MB | 平均 {2,5:N2} MB/s | 完成       " -f ($downloaded / 1MB), ($totalBytes / 1MB), $mbs)
        } else {
            Write-Host ("`r  已下载 {0,6:N2} MB | 平均 {1,5:N2} MB/s | 完成       " -f ($downloaded / 1MB), $mbs)
        }
    } finally {
        $outStream.Dispose()
        $inStream.Dispose()
        $resp.Dispose()
    }
}

try {
    $downloaded = $false
    $lastErr = $null

    foreach ($base in $candidates) {
        try {
            Write-Host "[ACE-Music] 连接下载源: $base"
            Invoke-WebRequest -UseBasicParsing -Uri "$base/$asset.sha256" -OutFile $shaPath -TimeoutSec 15
            $expected = ((Get-Content -LiteralPath $shaPath -Raw).Trim() -split "\s+")[0].ToLowerInvariant()
            if ($expected -notmatch "^[0-9a-f]{64}$") {
                throw "Invalid checksum format from $base"
            }

            Invoke-ResumableDownload -Url "$base/$asset" -OutFile $partPath -ExpectedSha $expected

            $actual = (Get-FileHash -LiteralPath $partPath -Algorithm SHA256).Hash.ToLowerInvariant()
            if ($actual -ne $expected) {
                Remove-Item -LiteralPath $partPath -Force -ErrorAction SilentlyContinue
                throw "SHA-256 mismatch from $base! Expected $expected, got $actual."
            }
            Write-Host "[ACE-Music] SHA-256 校验通过: $actual" -ForegroundColor Green
            $downloaded = $true
            break
        } catch {
            $lastErr = $_.Exception.Message
            Write-Host ""
            Write-Host "[ACE-Music] 当前源不可用（$lastErr），自动尝试下一个镜像源..." -ForegroundColor Yellow
        }
    }

    if (-not $downloaded) {
        throw "All download sources failed. Last error: $lastErr"
    }

    $zipPath = Join-Path $CacheDir $asset
    Move-Item -LiteralPath $partPath -Destination $zipPath -Force
    New-Item -ItemType Directory -Force -Path $extractDir | Out-Null
    Expand-Archive -LiteralPath $zipPath -DestinationPath $extractDir -Force

    $exeFound = Get-ChildItem -LiteralPath $extractDir -Recurse -Filter "acemusic.exe" -File | Select-Object -First 1
    if (-not $exeFound) {
        throw "acemusic.exe not found inside $asset"
    }

    # Atomic-style replacement with backup.
    $dest = Join-Path $InstallDir "acemusic.exe"
    $prev = Join-Path $InstallDir "acemusic.previous.exe"
    $tempDest = Join-Path $InstallDir (".acemusic." + [IO.Path]::GetRandomFileName() + ".exe")

    Copy-Item -LiteralPath $exeFound.FullName -Destination $tempDest -Force
    if (Test-Path -LiteralPath $dest) {
        Move-Item -LiteralPath $dest -Destination $prev -Force
    }
    Move-Item -LiteralPath $tempDest -Destination $dest -Force

    # Cleanup completed cache files only after installation succeeds.
    Remove-Item -LiteralPath $zipPath, $partPath, $shaPath -Force -ErrorAction SilentlyContinue
    Write-Host "[ACE-Music] 引擎安装完成 -> $dest" -ForegroundColor Green
} finally {
    if (Test-Path -LiteralPath $extractDir) {
        Remove-Item -LiteralPath $extractDir -Recurse -Force -ErrorAction SilentlyContinue
    }
}
