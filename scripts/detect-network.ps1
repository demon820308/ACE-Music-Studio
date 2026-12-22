<#
.SYNOPSIS
  Probe direct GitHub/HuggingFace connectivity when no proxy is configured,
  and emit China mirror env vars (KEY=VALUE) for automatic fallback.
#>
[CmdletBinding()]
param()

Set-StrictMode -Version Latest
$ErrorActionPreference = "SilentlyContinue"
[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
$ProgressPreference = "SilentlyContinue"

# Respect user-configured proxy.
if ($env:HTTP_PROXY -or $env:HTTPS_PROXY -or $env:http_proxy -or $env:https_proxy) {
    exit 0
}

function Test-UrlOk([string]$Url, [int]$TimeoutSec = 5) {
    try {
        $resp = Invoke-WebRequest -UseBasicParsing -Uri $Url -TimeoutSec $TimeoutSec -MaximumRedirection 5
        return ($resp.StatusCode -ge 200 -and $resp.StatusCode -lt 400)
    } catch {
        return $false
    }
}

$repo = "ACE-Music/ACE-Music-V1-Flash"
$engineVersion = "v0.3.3"
$officialBase = "https://github.com/$repo/releases/download/$engineVersion"
$probeFile = "acemusic-windows-amd64.zip.sha256"
$ghMirrors = @(
    "https://gh-proxy.com",
    "https://v6.gh-proxy.org",
    "https://ghfast.top"
)

# 1. Probe GitHub Releases (only if user didn't override)
if (-not $env:ACEMUSIC_RELEASE_BASE_URL -and -not $env:GITHUB_MIRROR) {
    if (-not (Test-UrlOk "$officialBase/$probeFile" 5)) {
        foreach ($m in $ghMirrors) {
            if (Test-UrlOk "$m/$officialBase/$probeFile" 6) {
                Write-Output "ACEMUSIC_RELEASE_BASE_URL=$m/$officialBase"
                if (-not $env:UV_PYTHON_INSTALL_MIRROR) {
                    Write-Output "UV_PYTHON_INSTALL_MIRROR=$m/https://github.com/astral-sh/python-build-standalone/releases/download"
                }
                Write-Output "ACEMUSIC_NET_FALLBACK=1"
                break
            }
        }
    }
}

# 2. Probe HuggingFace; if unreachable, switch model source + PyPI/uv + HF mirror automatically
if (-not (Test-UrlOk "https://huggingface.co" 4)) {
    if (-not $env:ACEMUSIC_MODEL_SOURCE) {
        Write-Output "ACEMUSIC_MODEL_SOURCE=modelscope"
    }
    if (-not $env:HF_ENDPOINT) {
        Write-Output "HF_ENDPOINT=https://hf-mirror.com"
    }
    if (-not $env:UV_INDEX_URL -and -not $env:UV_DEFAULT_INDEX) {
        $pypi = "https://pypi.tuna.tsinghua.edu.cn/simple"
        if (-not (Test-UrlOk $pypi 4)) {
            $pypi = "https://mirrors.aliyun.com/pypi/simple/"
        }
        Write-Output "UV_DEFAULT_INDEX=$pypi"
        Write-Output "UV_INDEX_URL=$pypi"
        Write-Output "PIP_INDEX_URL=$pypi"
    }
    Write-Output "ACEMUSIC_NET_FALLBACK=1"
}
