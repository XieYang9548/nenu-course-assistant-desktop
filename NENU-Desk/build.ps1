$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
$compiler = "$env:Windir\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
$build = Join-Path $PSScriptRoot '.build'
New-Item -ItemType Directory -Force $build | Out-Null
$html = Get-Content -LiteralPath src\index.html -Raw -Encoding UTF8
$style = Get-Content -LiteralPath src\desk.css -Raw -Encoding UTF8
$html = $html.Replace('<link rel="stylesheet" href="desk.css">', "<style>$style</style>")
$loginStyle = Get-Content -LiteralPath src\login.css -Raw -Encoding UTF8
$html = $html.Replace('<link rel="stylesheet" href="login.css">', "<style>$loginStyle</style>")
$scheduleStyle = Get-Content -LiteralPath src\schedule.css -Raw -Encoding UTF8
$html = $html.Replace('<link rel="stylesheet" href="schedule.css">', "<style>$scheduleStyle</style>")
foreach ($name in 'timetable.js','priority.js','core.js','demo.js','desk.js','schedule.js','login.js') {
    $scriptText = Get-Content -LiteralPath "src\$name" -Raw -Encoding UTF8
    $html = $html.Replace("<script src=""$name""></script>", "<script>$scriptText</script>")
}
[IO.File]::WriteAllText("$build\desk.html",$html)
Add-Type -AssemblyName System.Drawing
$bitmap = [Drawing.Bitmap]::new(64,64)
$graphics = [Drawing.Graphics]::FromImage($bitmap)
$graphics.SmoothingMode = 'AntiAlias'
$blue = [Drawing.SolidBrush]::new([Drawing.Color]::FromArgb(80,85,232))
$graphics.FillEllipse($blue,0,0,64,64)
$graphics.FillPolygon([Drawing.Brushes]::White,[Drawing.Point[]]@('11,17','30,23','30,50','11,43'))
$graphics.FillPolygon([Drawing.Brushes]::White,[Drawing.Point[]]@('34,23','53,17','53,43','34,50'))
$graphics.FillRectangle([Drawing.Brushes]::Aquamarine,43,13,7,18)
$icon = [Drawing.Icon]::FromHandle($bitmap.GetHicon())
$out = [IO.File]::Create("$build\desk.ico")
$icon.Save($out)
$out.Dispose()
$icon.Dispose()
$graphics.Dispose()
$bitmap.Dispose()
$blue.Dispose()
& $compiler /nologo /target:winexe /platform:x64 /optimize+ /codepage:65001 /r:lib\Microsoft.Web.WebView2.WinForms.dll /r:lib\Microsoft.Web.WebView2.Core.dll /r:System.Web.Extensions.dll /r:System.Security.dll /resource:.build\desk.html,desk.html /win32icon:.build\desk.ico /out:.build\NENU-Desk.exe src\Desktop.cs src\Login.cs src\LocalData.cs
if ($LASTEXITCODE -ne 0) { throw 'Compilation failed' }
Copy-Item lib .build -Recurse -Force
if (!(Get-Process NENU-Desk -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq "$PSScriptRoot\NENU-Desk.exe" })) {
    Copy-Item .build\NENU-Desk.exe NENU-Desk.exe -Force
}
