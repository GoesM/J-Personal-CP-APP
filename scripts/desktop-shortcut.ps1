$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$pkg = Get-Content -LiteralPath (Join-Path $root 'package.json') -Raw -Encoding UTF8 | ConvertFrom-Json
if ($pkg.name -ne 'j-personal-cp' -or $pkg.version -notmatch '^\d+\.\d+\.\d+$') {
    throw '请检查情侣 APP 项目名称和版本。'
}

$release = Join-Path $root 'release'
$directory = Join-Path $release ("windows-" + $pkg.version)
$exe = Join-Path $directory 'J人情侣APP.exe'
$icon = Join-Path $directory 'resources\app\assets\icon.ico'
$appearance = Join-Path ([Environment]::GetFolderPath('ApplicationData')) 'j-personal-cp\appearance.json'
if (Test-Path -LiteralPath $appearance -PathType Leaf) {
    try {
        $key = (Get-Content -LiteralPath $appearance -Encoding UTF8 -Raw | ConvertFrom-Json).key
        if ($key -is [string] -and $key -cmatch '\A[ie][ns][tf][jp]_[ie][ns][tf][jp]\z') {
            $candidate = Join-Path $directory "resources\app\assets\mbti\$key.ico"
            if (Test-Path -LiteralPath $candidate -PathType Leaf) { $icon = $candidate }
        }
    } catch {
        Write-Warning '无法读取本机图标设置，将使用默认心形图标。'
    }
}
foreach ($file in @($exe, $icon)) {
    if (-not (Test-Path -LiteralPath $file -PathType Leaf)) { throw "发行文件不存在，已保留原快捷方式。$file" }
}
$packed = Get-Content -LiteralPath (Join-Path $directory 'resources\app\package.json') -Raw -Encoding UTF8 | ConvertFrom-Json
if ($packed.name -ne $pkg.name -or $packed.version -ne $pkg.version) {
    throw '发行目录中的应用或版本不匹配，已保留原快捷方式。'
}

$desktop = [Environment]::GetFolderPath('DesktopDirectory')
if (-not $desktop) { throw '无法定位当前用户桌面。' }
$path = Join-Path $desktop 'J人-情侣APP.lnk'
$shell = New-Object -ComObject WScript.Shell
$link = $shell.CreateShortcut($path)
if (Test-Path -LiteralPath $path) {
    $owned = '^' + [regex]::Escape($release) + '\\windows-\d+\.\d+\.\d+\\J人情侣APP\.exe$'
    if ($link.TargetPath -notmatch $owned) { throw "同名快捷方式不属于本项目，未覆盖。$path" }
}

$link.TargetPath = $exe
$link.WorkingDirectory = $directory
$link.Arguments = ''
$link.IconLocation = "$icon,0"
$link.Description = "J人情侣APP v$($pkg.version)"
$link.Save()

$saved = $shell.CreateShortcut($path)
if ($saved.TargetPath -ne $exe -or $saved.WorkingDirectory -ne $directory -or
    $saved.IconLocation -notmatch ('^' + [regex]::Escape($icon) + ',\s*0$') -or $saved.Arguments) {
    throw "桌面快捷方式校验失败。$path"
}
Write-Output "已验证 $path -> $exe"
