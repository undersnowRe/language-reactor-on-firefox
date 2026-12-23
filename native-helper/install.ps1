param([string]$Folder='G:\マイドライブ\RL Study')
$ErrorActionPreference='Stop'
$root=Join-Path $env:LOCALAPPDATA 'RLStudyBackup'
$python=(Get-Command python.exe).Source
$folderPath=[IO.Path]::GetFullPath($Folder)
if(!(Test-Path (Split-Path $folderPath -Parent))){$folderPath=Join-Path $env:USERPROFILE 'RL Study'}
New-Item -ItemType Directory -Path $root -Force | Out-Null
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'host.py') -Destination $root
$utf8=[Text.UTF8Encoding]::new($false)
if(!(Test-Path "$root\folder.txt")){[IO.File]::WriteAllText("$root\folder.txt",$folderPath,$utf8)}
[IO.File]::WriteAllText("$root\run.bat","@echo off`r`n`"$python`" -I -B `"%~dp0host.py`"`r`n",[Text.Encoding]::Default)
$manifest=@{name='org.rlstudy.backup';description='RL Study local Drive backup';path="$root\run.bat";type='stdio';allowed_extensions=@('lr-original-audio@local.invalid')}
[IO.File]::WriteAllText("$root\manifest.json",($manifest|ConvertTo-Json),$utf8)
$key=[Microsoft.Win32.Registry]::CurrentUser.CreateSubKey('Software\Mozilla\NativeMessagingHosts\org.rlstudy.backup')
$key.SetValue('',"$root\manifest.json")
$key.Close()
