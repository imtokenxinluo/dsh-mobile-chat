# 把备案号注入到「已安装」的手机插件副本里。
#
# 为什么要单独一步：源码里的 #icp 是空的（不能带进 npm 包），
# 而 `pnpm add file:...` 每次都会用源码覆盖安装目录，注入的内容会丢。
# 每次同步插件之后跑一次这个脚本即可。
#
#   pwsh -File apply-icp.ps1
#   pwsh -File apply-icp.ps1 -Icp '粤ICP备12345678号'

param(
    [string]$Icp = '蜀ICP备2026076137号',
    [string]$ProfileHome = 'D:\tool\dsh_data\profiles\web'
)

$ErrorActionPreference = 'Stop'

$indexPath = Join-Path $ProfileHome 'node_modules\dsh-mobile-chat\web\index.html'
if (-not (Test-Path $indexPath)) {
    Write-Error "找不到安装副本：$indexPath（先装插件：dsh plugin --profile web add dsh-mobile-chat）"
}

$html = [IO.File]::ReadAllText($indexPath, [Text.Encoding]::UTF8)
if ($html.Contains($Icp)) {
    Write-Host "已经注入过了：$Icp"
    return
}

$link = '<a href="https://beian.miit.gov.cn" target="_blank" rel="noopener">' + $Icp + '</a>'
$filled = '<div id="icp" class="icp">' + $link + '</div>'

if (-not $html.Contains('<div id="icp" class="icp" hidden></div>')) {
    Write-Error '页面里没有空的 #icp 占位，插件版本可能变了，请检查 web/index.html'
}

$html = $html.Replace('<div id="icp" class="icp" hidden></div>', $filled)
[IO.File]::WriteAllText($indexPath, $html, (New-Object Text.UTF8Encoding($false)))

Write-Host "已注入：$Icp"
Write-Host "刷新手机页面即可看到（前端文件每次请求读盘，不用重启 DSH）"
