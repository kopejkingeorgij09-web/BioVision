#Requires -Version 5.1
<#
.SYNOPSIS
  Interactive smoke test for the Polya Student x64 portable ZIP and per-user installer.
.DESCRIPTION
  Run only as a standard user in a NEW, dedicated, disposable Windows test account.
  Uses the shipped UI for the note-persistence check. The tester types a token read
  from their note on each launch. The script does not read or edit note contents.
  Uninstalls only the app it just installed. Leaves the profile, ZIP extract and report.
.EXAMPLE
  .\validate-windows.ps1 -PortableZip .\portable.zip -Installer .\setup.exe -DisposableAccount
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$PortableZip,
    [Parameter(Mandatory)][string]$Installer,
    [Parameter(Mandatory)][switch]$DisposableAccount,
    [ValidatePattern('^[0-9a-fA-F]{64}$')][string]$PortableSha256,
    [ValidatePattern('^[0-9a-fA-F]{64}$')][string]$InstallerSha256
)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
if (!$DisposableAccount -or $env:OS -ne 'Windows_NT' -or ![Environment]::Is64BitOperatingSystem -or ![Environment]::Is64BitProcess) {
    throw 'Use 64-bit PowerShell on Windows in a new disposable standard-user account.'
}
$identity = [Security.Principal.WindowsIdentity]::GetCurrent()
$principal = New-Object Security.Principal.WindowsPrincipal($identity)
if ($principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { throw 'Use a non-elevated, standard-user test account.' }
$installDir = Join-Path $env:LOCALAPPDATA 'Programs\PolyaStudent'
$profileParent = Join-Path $env:LOCALAPPDATA 'PolyaStudent'
$profileDir = Join-Path $profileParent 'User Data'
$installed = Join-Path $installDir 'PolyaStudent.exe'
$appClassKey = 'HKCU:\Software\Classes\.polya'
$progID = 'PolyaStudent.Course'
$ownClass = Join-Path 'HKCU:\Software\Classes' $progID
$uninstallKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\PolyaStudent'
if ((Test-Path -LiteralPath $installDir) -or (Test-Path -LiteralPath $profileParent) -or (Test-Path -LiteralPath $appClassKey) -or (Test-Path -LiteralPath $ownClass) -or (Test-Path -LiteralPath $uninstallKey) -or (Get-Process -Name 'PolyaStudent' -ErrorAction SilentlyContinue)) {
    throw 'Existing Polya install, profile, association or process found. Use a fresh test account. Nothing was changed.'
}
$zip = (Resolve-Path -LiteralPath $PortableZip).ProviderPath
$setup = (Resolve-Path -LiteralPath $Installer).ProviderPath
$zipHash = (Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash
$setupHash = (Get-FileHash -LiteralPath $setup -Algorithm SHA256).Hash
if (($PortableSha256 -and $zipHash -ne $PortableSha256) -or ($InstallerSha256 -and $setupHash -ne $InstallerSha256)) { throw 'Release SHA-256 mismatch.' }
$testDir = Join-Path ([IO.Path]::GetTempPath()) ('Polya Student QA ' + [Guid]::NewGuid().ToString('N'))
$null = New-Item -ItemType Directory -Path $testDir
$events = New-Object 'System.Collections.Generic.List[string]'
$report = [ordered]@{success=$false; windows=[Environment]::OSVersion.VersionString; processor=$env:PROCESSOR_ARCHITECTURE; portableSHA256=$zipHash; installerSHA256=$setupHash; profile=$profileDir; checks=$events}

function Mark([string]$name) { $events.Add($name); Write-Host "PASS $name" }
function Assert-X64PE([string]$path) {
    $stream = [IO.File]::OpenRead($path)
    $reader = [IO.BinaryReader]::new($stream)
    try {
        if ($reader.ReadUInt16() -ne 0x5A4D) { throw 'Missing DOS MZ header.' }
        $stream.Position = 0x3c
        $stream.Position = $reader.ReadUInt32()
        if ($reader.ReadUInt32() -ne 0x4550 -or $reader.ReadUInt16() -ne 0x8664) { throw 'Portable application is not an x64 PE.' }
    } finally { $reader.Dispose() }
}
function Wait-AppWindow([string]$path) {
    $p = Start-Process -FilePath $path -PassThru
    $until = [DateTime]::UtcNow.AddSeconds(60)
    do {
        $p.Refresh()
        if ($p.HasExited) { throw "Application exited before showing a window (exit $($p.ExitCode))." }
        if ($p.MainWindowHandle -ne [IntPtr]::Zero -and $p.Responding) { return $p }
        Start-Sleep -Milliseconds 250
    } while ([DateTime]::UtcNow -lt $until)
    throw 'No responsive application window in 60 seconds.'
}
function Close-TestWindow($p) {
    if (!$p.CloseMainWindow()) { throw 'The test window did not accept a normal close request.' }
    if (!$p.WaitForExit(30000)) { throw 'The test application did not exit after closing its window.' }
}
function Assert-Profile {
    $db = Join-Path $profileDir 'IndexedDB'
    if (!(Test-Path -LiteralPath $db -PathType Container)) { throw 'Missing IndexedDB in the shared Windows profile.' }
    $origin = @(Get-ChildItem -LiteralPath $db -Directory | Where-Object { $_.Name -match '^polya-student_library_[^\\]*\.indexeddb\.leveldb$' })
    if ($origin.Count -ne 1 -or !(Test-Path -LiteralPath (Join-Path $origin[0].FullName 'CURRENT') -PathType Leaf)) { throw 'Cannot find the polya-student://library/ LevelDB in the expected user profile.' }
}
function Run-Installer {
    $p = Start-Process -FilePath $setup -ArgumentList '/S' -PassThru
    if (!$p.WaitForExit(180000) -or $p.ExitCode -ne 0) { throw 'The NSIS per-user installer did not finish successfully.' }
    if (!(Test-Path -LiteralPath $installed -PathType Leaf)) { throw 'No installed application at the expected per-user path.' }
}
function Verify-Token([string]$expected, [string]$stage) {
    Write-Host "Open the saved QA note in the app ($stage). Read the token from the body."
    if ((Read-Host 'Type the token as shown in the reopened note') -cne $expected) { throw "Saved note failed verification at stage $stage." }
}
try {
    Expand-Archive -LiteralPath $zip -DestinationPath $testDir
    $portableFiles = @(Get-ChildItem -LiteralPath $testDir -Recurse -File -Filter 'PolyaStudent.exe')
    if ($portableFiles.Count -ne 1) { throw 'The portable ZIP must contain exactly one PolyaStudent.exe.' }
    $portable = $portableFiles[0].FullName
    Assert-X64PE $portable
    Mark 'Portable executable has the x64 PE header'
    $p = Wait-AppWindow $portable
    Mark 'Portable executable opened from a path with spaces'
    $token = 'polya-' + [Guid]::NewGuid().ToString('N').Substring(0,8)
    Write-Host "Create a local notebook or text note named Windows QA. Enter $token in its body, leave the editor so the app saves, and return here."
    if ((Read-Host 'Type SAVED after the app saved the note') -cne 'SAVED') { throw 'Note creation not confirmed.' }
    Close-TestWindow $p
    Assert-Profile
    Mark 'Portable launch created local IndexedDB under the shared profile/origin'
    Run-Installer
    $portableExeHash = (Get-FileHash -LiteralPath $portable -Algorithm SHA256).Hash
    if ((Get-FileHash -LiteralPath $installed -Algorithm SHA256).Hash -ne $portableExeHash) { throw 'The installed EXE differs from the portable EXE.' }
    Mark 'Per-user silent install and executable byte identity'
    $p = Wait-AppWindow $installed
    Verify-Token $token 'installed version after portable launch'
    Close-TestWindow $p
    Assert-Profile
    Mark 'Installed version reopened the portable note and retained the profile'
    $uninstallInfo = Get-Item -LiteralPath $uninstallKey
    $uninstaller = Join-Path $installDir 'Uninstall.exe'
    $report.uninstallCommand = $uninstallInfo.GetValue('UninstallString','')
    $report.displayVersion = $uninstallInfo.GetValue('DisplayVersion','')
    if (!(Test-Path -LiteralPath $uninstaller -PathType Leaf) -or $report.uninstallCommand.Trim('"') -ine $uninstaller) { throw 'Incorrect per-user uninstall registration.' }
    if ($report.displayVersion -notmatch '^1\.1\.1(?:$|[ .+(-])') { throw 'Unexpected display version in uninstall registration.' }
    Mark 'Per-user uninstall registration and version'
    $openWith = Get-Item -LiteralPath (Join-Path $appClassKey 'OpenWithProgids')
    $opener = (Get-Item -LiteralPath (Join-Path $ownClass 'shell\open\command')).GetValue('','')
    if ($openWith.GetValueNames() -notcontains $progID -or $opener -ine ('"' + $installed + '" "%1"')) { throw 'Incorrect .polya Open With registration or unquoted file argument.' }
    $defaultProgram = (Get-Item -LiteralPath $appClassKey).GetValue('', '')
    if ($defaultProgram -eq $progID) { throw 'The installer unexpectedly forced the default handler.' }
    Mark 'Open With registration, quoted path and argument, existing default preserved'
    Run-Installer
    $p = Wait-AppWindow $installed
    Verify-Token $token 'reinstall'
    Close-TestWindow $p
    Assert-Profile
    Mark 'Same-version reinstall preserved the note'
    # /S is used only on the uninstaller created in the verified, previously absent directory.
    $u = Start-Process -FilePath $uninstaller -ArgumentList '/S' -PassThru
    if (!$u.WaitForExit(60000) -or $u.ExitCode -ne 0) { throw 'Uninstall did not finish normally.' }
    # The NSIS uninstaller can re-execute from TEMP and release the original process early.
    $until = [DateTime]::UtcNow.AddSeconds(60)
    while (((Test-Path -LiteralPath $installed) -or (Test-Path -LiteralPath $uninstallKey) -or (Test-Path -LiteralPath $ownClass)) -and [DateTime]::UtcNow -lt $until) { Start-Sleep -Milliseconds 250 }
    if ((Test-Path -LiteralPath $installed) -or (Test-Path -LiteralPath $uninstallKey) -or (Test-Path -LiteralPath $ownClass)) { throw 'Application or its registration remained after uninstall.' }
    Assert-Profile
    $p = Wait-AppWindow $portable
    Verify-Token $token 'portable after uninstall'
    Close-TestWindow $p
    Mark 'Uninstall removed the app registration and retained the usable note'
    $report.success = $true
} catch {
    $report.error = $_.Exception.Message
    throw
} finally {
    $reportPath = Join-Path $testDir 'windows-qa.json'
    $report | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath $reportPath -Encoding UTF8
    Write-Host "QA report: $reportPath"
}
