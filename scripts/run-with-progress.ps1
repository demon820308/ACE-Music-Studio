<#
.SYNOPSIS
  Run a long-running CLI command (acemusic setup / download) while displaying
  live disk/download speed, cumulative written MB/GB, and elapsed time in both
  the console and window title bar (solves uv non-TTY silent downloads like torch 3.3GiB).
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)]
    [string]$FilePath,
    [Parameter(Mandatory = $true)]
    [string]$Arguments,
    [int]$OverallPercent = 40,
    [string]$StageLabel = "正在下载"
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

function Format-Bytes([double]$Bytes) {
    if ($Bytes -ge 1GB) { return ("{0:N2} GB" -f ($Bytes / 1GB)) }
    return ("{0:N1} MB" -f ($Bytes / 1MB))
}

function Format-Elapsed([TimeSpan]$Ts) {
    if ($Ts.TotalHours -ge 1) { return ("{0:D2}:{1:D2}:{2:D2}" -f [int]$Ts.TotalHours, $Ts.Minutes, $Ts.Seconds) }
    return ("{0:D2}:{1:D2}" -f $Ts.Minutes, $Ts.Seconds)
}

function Get-DescendantProcs([int]$RootPid) {
    $all = @(Get-CimInstance Win32_Process -ErrorAction SilentlyContinue)
    $ids = [System.Collections.Generic.HashSet[int]]::new()
    [void]$ids.Add($RootPid)
    $changed = $true
    while ($changed) {
        $changed = $false
        foreach ($p in $all) {
            if ($ids.Contains([int]$p.ParentProcessId) -and -not $ids.Contains([int]$p.ProcessId)) {
                [void]$ids.Add([int]$p.ProcessId)
                $changed = $true
            }
        }
    }
    return @($all | Where-Object { $ids.Contains([int]$_.ProcessId) })
}

$psi = New-Object System.Diagnostics.ProcessStartInfo
$psi.FileName = $FilePath
$psi.Arguments = $Arguments
$psi.UseShellExecute = $false
$proc = New-Object System.Diagnostics.Process
$proc.StartInfo = $psi
[void]$proc.Start()

$sw = [System.Diagnostics.Stopwatch]::StartNew()
$seen = @{}
$totalBytes = 0.0
$lastPrintSec = -10.0
$idleTicks = 0

try {
    while (-not $proc.HasExited) {
        Start-Sleep -Seconds 2
        if ($proc.HasExited) { break }

        $procs = Get-DescendantProcs -RootPid $proc.Id
        $delta = 0.0
        foreach ($p in $procs) {
            $id = [int]$p.ProcessId
            $cur = [double]$p.WriteTransferCount
            $prev = if ($seen.ContainsKey($id)) { $seen[$id] } else { 0.0 }
            if ($cur -gt $prev) { $delta += ($cur - $prev) }
            $seen[$id] = $cur
        }
        $totalBytes += $delta
        $speedMBs = ($delta / 2.0) / 1MB
        $elapsedStr = Format-Elapsed $sw.Elapsed
        $writtenStr = Format-Bytes $totalBytes

        if ($delta -gt 0) {
            $idleTicks = 0
            $title = ("ACE Music Studio [总进度 {0}%] {1} | 已写入 {2} | {3:N2} MB/s | {4}" -f $OverallPercent, $StageLabel, $writtenStr, $speedMBs, $elapsedStr)
        } else {
            $idleTicks++
            $title = ("ACE Music Studio [总进度 {0}%] {1} | 已写入 {2} | 处理中... | {3}" -f $OverallPercent, $StageLabel, $writtenStr, $elapsedStr)
        }
        try { $Host.UI.RawUI.WindowTitle = $title } catch {}

        # Print a clean heartbeat line every 6s so users always know it is alive (even when uv is silent).
        if (($sw.Elapsed.TotalSeconds - $lastPrintSec) -ge 6.0) {
            $lastPrintSec = $sw.Elapsed.TotalSeconds
            if ($delta -gt 0) {
                Write-Host ("[进度] {0} | 累计写入 {1} | 实时速度 {2:N2} MB/s | 已耗时 {3}" -f $StageLabel, $writtenStr, $speedMBs, $elapsedStr) -ForegroundColor DarkCyan
            } elseif ($idleTicks -ge 3) {
                Write-Host ("[进度] {0} | 累计写入 {1} | 正在等待网络/解压处理... | 已耗时 {2}" -f $StageLabel, $writtenStr, $elapsedStr) -ForegroundColor DarkGray
            }
        }
    }
} finally {
    try { $proc.WaitForExit() } catch {}
}

$code = [int]$proc.ExitCode
$proc.Dispose()
exit $code
