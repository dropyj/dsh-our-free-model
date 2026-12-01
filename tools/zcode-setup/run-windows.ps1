# run-windows.ps1 — Windows 一键运行（右键“使用 PowerShell 运行”，或在终端里 .\run-windows.ps1）
# 透传所有参数给主脚本，例如： .\run-windows.ps1 --dry-run
$ErrorActionPreference = 'Stop'
$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path

$node = Get-Command node -ErrorAction SilentlyContinue
if (-not $node) {
    Write-Host '✗ 没找到 Node.js。Our Free Model 本身就需要 Node ^22.19 或 >=24，请先装 Node 并确保它已启动过一次独立服务。' -ForegroundColor Red
    Read-Host '按回车退出'
    exit 1
}
& node (Join-Path $scriptDir 'setup-zcode-ofm.mjs') @args
$code = $LASTEXITCODE
Read-Host '按回车退出'
exit $code
