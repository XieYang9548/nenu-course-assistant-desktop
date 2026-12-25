$ErrorActionPreference='Stop'
Set-Location (Split-Path -Parent $PSScriptRoot)
& .\build.ps1
$compiler = "$env:Windir\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
& $compiler /nologo /target:winexe /platform:x64 /define:FIXTURE /codepage:65001 /r:lib\Microsoft.Web.WebView2.WinForms.dll /r:lib\Microsoft.Web.WebView2.Core.dll /r:System.Web.Extensions.dll /r:System.Security.dll /resource:.build\desk.html,desk.html /out:.build\BridgeTest.exe src\Desktop.cs src\Login.cs src\LocalData.cs tests\Fixture.cs
if ($LASTEXITCODE -ne 0) { throw 'Compilation failed' }
Copy-Item lib .build -Recurse -Force
$process = Start-Process .build\BridgeTest.exe -PassThru -WindowStyle Hidden
if (!$process.WaitForExit(35000)) { $process.Kill(); throw 'Timeout' }
if ($process.ExitCode -eq 0) {
    $process = Start-Process .build\BridgeTest.exe -ArgumentList '--resume' -PassThru -WindowStyle Hidden
    if (!$process.WaitForExit(35000)) { $process.Kill(); throw 'Restart test timeout' }
}
Get-Content "$env:TEMP\NENUDesk-bridge.txt" -Encoding UTF8
if ($process.ExitCode -ne 0) { throw 'Bridge test failed' }
