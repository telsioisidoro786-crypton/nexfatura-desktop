#===============================================================================
# NexFatura Installer — v1.27.7
# Instalador alternativo (sem NSIS/rcedit — ambiente offline)
# Execução: PowerShell -ExecutionPolicy Bypass -File build\install.ps1
#===============================================================================

$ErrorActionPreference = 'Stop'
$APP_NAME   = 'NexFatura'
$APP_VER    = '1.27.7'
$APP_PUB    = 'NexFatura Team'
$INSTALLDIR = "$env:ProgramFiles\NexFatura"
$SOURCE     = Join-Path $PSScriptRoot '..\dist\win-unpacked'
$ICON       = Join-Path $PSScriptRoot '..\build\icon.ico'

Write-Host "==============================================" -ForegroundColor Cyan
Write-Host "  NexFatura PDV — Instalador v$APP_VER" -ForegroundColor Cyan
Write-Host "==============================================" -ForegroundColor Cyan
Write-Host ""

# Verificar se o source existe
if (-not (Test-Path $SOURCE)) {
    Write-Error "Pasta de origem não encontrada: $SOURCE"
    exit 1
}

# Criar diretório de instalação
if (-not (Test-Path $INSTALLDIR)) {
    New-Item -ItemType Directory -Path $INSTALLDIR -Force | Out-Null
    Write-Host "Criado: $INSTALLDIR" -ForegroundColor Green
}

# Copiar todos os arquivos
Write-Host "Copiando arquivos..." -ForegroundColor Yellow
Get-ChildItem -Path $SOURCE -Recurse | ForEach-Object {
    $relPath = $_.FullName.Substring($SOURCE.Length)
    $destPath = Join-Path $INSTALLDIR $relPath
    if ($_.PSIsContainer) {
        if (-not (Test-Path $destPath)) { New-Item -ItemType Directory -Path $destPath | Out-Null }
    } else {
        Copy-Item -Path $_.FullName -Destination $destPath -Force
    }
}
Write-Host "Arquivos copiados com sucesso." -ForegroundColor Green

# Criar atalho na área de trabalho
$desktop = [Environment]::GetFolderPath('Desktop')
$shortcut = Join-Path $desktop "$APP_NAME.lnk"
$ws = New-Object -ComObject WScript.Shell
$lnk = $ws.CreateShortcut($shortcut)
$lnk.TargetPath = Join-Path $INSTALLDIR 'NexFatura.exe'
$lnk.WorkingDirectory = $INSTALLDIR
$lnk.IconLocation = Join-Path $INSTALLDIR 'build\icon.ico'
$lnk.Description = "NexFatura PDV v$APP_VER"
$lnk.Save()
Write-Host "Atalho criado na área de trabalho." -ForegroundColor Green

# Criar atalho no Menu Iniciar
$startMenu = [Environment]::GetFolderPath('Programs')
$shortcutSM = Join-Path $startMenu "$APP_NAME.lnk"
$lnkSM = $ws.CreateShortcut($shortcutSM)
$lnkSM.TargetPath = Join-Path $INSTALLDIR 'NexFatura.exe'
$lnkSM.WorkingDirectory = $INSTALLDIR
$lnkSM.IconLocation = Join-Path $INSTALLDIR 'build\icon.ico'
$lnkSM.Description = "NexFatura PDV v$APP_VER"
$lnkSM.Save()
Write-Host "Atalho criado no Menu Iniciar." -ForegroundColor Green

# Registro de desinstalação
$regKey = "HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\$APP_NAME"
if (-not (Test-Path $regKey)) { New-Item -Path $regKey | Out-Null }
Set-ItemProperty -Path $regKey -Name "DisplayName" -Value "$APP_NAME $APP_VER"
Set-ItemProperty -Path $regKey -Name "Publisher" -Value $APP_PUB
Set-ItemProperty -Path $regKey -Name "DisplayVersion" -Value $APP_VER
Set-ItemProperty -Path $regKey -Name "UninstallString" -Value "`"$INSTALLDIR\uninstall.ps1`""
Set-ItemProperty -Path $regKey -Name "InstallLocation" -Value $INSTALLDIR

# Criar script de desinstalação
$uninstallScript = @"
#===============================================================================
# NexFatura Uninstaller — v$APP_VER
#===============================================================================
\$ErrorActionPreference = 'Stop'
\$INSTALLDIR = "$INSTALLDIR"
Write-Host "Removendo \$INSTALLDIR..." -ForegroundColor Yellow
if (Test-Path \$INSTALLDIR) { Remove-Item -Path \$INSTALLDIR -Recurse -Force }
Remove-Item -Path "$env:Desktop\$APP_NAME.lnk" -ErrorAction SilentlyContinue
Remove-Item -Path "$env:ProgramData\Microsoft\Windows\Start Menu\Programs\$APP_NAME.lnk" -ErrorAction SilentlyContinue
Remove-Item -Path "HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\$APP_NAME" -ErrorAction SilentlyContinue
Write-Host "Desinstalação concluída." -ForegroundColor Green
"@
$uninstallPath = Join-Path $INSTALLDIR 'uninstall.ps1'
$uninstallScript | Out-File -FilePath $uninstallPath -Encoding utf8

Write-Host ""
Write-Host "==============================================" -ForegroundColor Cyan
Write-Host "  Instalação concluída com sucesso!" -ForegroundColor Green
Write-Host "  Local: $INSTALLDIR" -ForegroundColor Cyan
Write-Host "  Executável: $INSTALLDIR\NexFatura.exe" -ForegroundColor Cyan
Write-Host "==============================================" -ForegroundColor Cyan
