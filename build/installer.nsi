; NexFatura Installer NSIS Script v1.27.7
; Gerado automaticamente — editar com cuidado

!define APP_NAME "NexFatura"
!define APP_VERSION "1.27.7"
!define APP_PUBLISHER "NexFatura Team"
!define APP_EXE "NexFatura.exe"
!define APP_ICON "icon.ico"
!define INSTALLER_NAME "NexFatura-Setup-1.27.7.exe"

RequestExecutionLevel asInvoker

!include "MUI2.nsh"

!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH

!insertmacro MUI_UNPAGE_WELCOME
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_UNPAGE_FINISH

!define MUI_ABORTWARNING
!define MUI_ICON "${APP_ICON}"
!define MUI_UNICON "${APP_ICON}"

!insertmacro MUI_RESERVEFILE_INSTALLOPTION_RUNTIMEFILES
!insertmacro MUI_LANGUAGE "Portuguese"

Name "${APP_NAME} ${APP_VERSION}"
OutFile "..\dist\${INSTALLER_NAME}"
InstallDir "$PROGRAMFILES64\NexFatura"
ShowInstDetails show

Section "MainSection" SEC01
  SetOutPath "$INSTDIR"
  File /r "..\win-unpacked\*.*"
  
  ; Criar atalho na área de trabalho
  CreateShortCut "$DESKTOP\${APP_NAME}.lnk" "$INSTDIR\${APP_EXE}" "" "${APP_ICON}" 0
  
  ; Criar atalho no menu iniciar
  CreateShortCut "$SMPROGRAMS\${APP_NAME}.lnk" "$INSTDIR\${APP_EXE}" "" "${APP_ICON}" 0
  
  ; Registro de desinstalação
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  WriteRegStr HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\${APP_NAME}" "DisplayName" "${APP_NAME} ${APP_VERSION}"
  WriteRegStr HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\${APP_NAME}" "Publisher" "${APP_PUBLISHER}"
  WriteRegStr HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\${APP_NAME}" "DisplayVersion" "${APP_VERSION}"
  WriteRegStr HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\${APP_NAME}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegStr HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\${APP_NAME}" "InstallLocation" "$INSTDIR"
SectionEnd

Section "Uninstall"
  Delete "$INSTDIR\Uninstall.exe"
  Delete "$DESKTOP\${APP_NAME}.lnk"
  Delete "$SMPROGRAMS\${APP_NAME}.lnk"
  RMDir /r "$INSTDIR"
  DeleteRegKey HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\${APP_NAME}"
SectionEnd
