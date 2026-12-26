; Builds the PRTG Dashboards installer. build.sh passes VERSION, EXE, NOTICES and OUT.
; Unattended: installer.exe /S /PORT=8443
Unicode true
; NSIS for Windows only makes 32-bit installers. The program inside is 64-bit either way.
!if /FileExists "${NSISDIR}/Stubs/zlib-amd64-unicode"
  Target amd64-unicode
!else
  Target x86-unicode
!endif
!include MUI2.nsh
!include nsDialogs.nsh
!include LogicLib.nsh
!include FileFunc.nsh
!include WinVer.nsh

!define NAME "PRTG Dashboards"
!define PROGRAM "prtg-dashboards.exe"
!define UNKEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\PRTGDashboards"

Name "${NAME}"
OutFile "${OUT}"
; Fixed on purpose: a service must not run from a folder other users can change.
InstallDir "$PROGRAMFILES64\PRTG Dashboards"
RequestExecutionLevel admin
SetCompressor /SOLID lzma
BrandingText "${NAME} ${VERSION}"
VIProductVersion "${VERSION}.0"
VIAddVersionKey ProductName "${NAME}"
VIAddVersionKey FileDescription "${NAME} installer"
VIAddVersionKey FileVersion "${VERSION}"
VIAddVersionKey ProductVersion "${VERSION}"
VIAddVersionKey LegalCopyright ""

Var Port
Var Field

!define MUI_ICON icon.ico
!define MUI_UNICON icon.ico
!define MUI_WELCOMEFINISHPAGE_BITMAP side.bmp
!define MUI_ABORTWARNING
!define MUI_WELCOMEPAGE_TITLE "Install ${NAME} ${VERSION}"
!define MUI_WELCOMEPAGE_TEXT "This installs ${NAME} as a Windows service, so it starts with this computer.$\r$\n$\r$\nInstall it on any computer that is always on and can reach your PRTG server. It doesn't need to be the PRTG server itself.$\r$\n$\r$\nIf an earlier version is installed, it is updated and keeps its dashboards and settings."
!insertmacro MUI_PAGE_WELCOME
Page custom PortPage PortLeave
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_TITLE "${NAME} is running"
!define MUI_FINISHPAGE_TEXT "On this computer, open https://localhost:$Port/admin to create the admin password and connect your PRTG server.$\r$\n$\r$\nOther computers use this computer's name instead of localhost."
!define MUI_FINISHPAGE_RUN
!define MUI_FINISHPAGE_RUN_TEXT "Open the admin page"
!define MUI_FINISHPAGE_RUN_FUNCTION OpenAdmin
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE English

!macro Tool ARGS ; result in $0, printed text in $1
  nsExec::ExecToStack '"$PLUGINSDIR\${PROGRAM}" ${ARGS}'
  Pop $0
  Pop $1
!macroend

Function .onInit
  SetShellVarContext all
  SetRegView 64
  ${IfNot} ${AtLeastWin10}
    MessageBox MB_ICONSTOP "${NAME} needs Windows 10, Windows Server 2016 or newer." /SD IDOK
    Abort
  ${EndIf}
  InitPluginsDir
  SetOutPath $PLUGINSDIR
  File "/oname=${PROGRAM}" "${EXE}"
  ${GetParameters} $R0
  ClearErrors
  ${GetOptions} $R0 "/PORT=" $Port
  ${If} ${Errors}
    !insertmacro Tool "suggest-port"
    StrCpy $Port $1
  ${EndIf}
FunctionEnd

Function PortPage
  !insertmacro MUI_HEADER_TEXT "Choose a port" "The dashboards open over HTTPS on this port."
  nsDialogs::Create 1018
  Pop $0
  ${NSD_CreateLabel} 0 0 100% 36u "443 is the usual port for HTTPS, and leaves the port out of the address. If something else on this computer uses it, pick another, such as 8443. You can change it later on the admin page."
  Pop $0
  ${NSD_CreateLabel} 0 44u 60u 10u "HTTPS port"
  Pop $0
  ${NSD_CreateNumber} 0 56u 60u 13u "$Port"
  Pop $Field
  ${NSD_SetTextLimit} $Field 5
  nsDialogs::Show
FunctionEnd

Function PortLeave
  ${NSD_GetText} $Field $Port
  !insertmacro Tool 'check-port -port "$Port"'
  ${If} $0 != 0
    MessageBox MB_ICONEXCLAMATION "$1"
    Abort
  ${EndIf}
FunctionEnd

Function OpenAdmin
  ; Through Explorer, so the browser doesn't run with administrator rights.
  Exec '"$WINDIR\explorer.exe" "$SMPROGRAMS\${NAME}\${NAME} Admin.lnk"'
FunctionEnd

Section "Install"
  DetailPrint "Stopping the earlier version, if there is one"
  !insertmacro Tool "stop"
  ${If} $0 != 0
    DetailPrint "$1"
    MessageBox MB_ICONSTOP "The earlier version couldn't be stopped, so nothing was changed.$\r$\n$\r$\n$1" /SD IDOK
    SetErrorLevel 2
    Abort
  ${EndIf}
  SetOutPath $INSTDIR
  File "/oname=${PROGRAM}" "${EXE}"
  File "/oname=Open source licenses.txt" "${NOTICES}"
  File "/oname=icon.ico" icon.ico
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  WriteRegStr HKLM "${UNKEY}" DisplayName "${NAME}"
  WriteRegStr HKLM "${UNKEY}" DisplayVersion "${VERSION}"
  WriteRegStr HKLM "${UNKEY}" DisplayIcon "$INSTDIR\icon.ico"
  WriteRegStr HKLM "${UNKEY}" UninstallString '"$INSTDIR\Uninstall.exe"'
  WriteRegStr HKLM "${UNKEY}" QuietUninstallString '"$INSTDIR\Uninstall.exe" /S'
  WriteRegDWORD HKLM "${UNKEY}" NoModify 1
  WriteRegDWORD HKLM "${UNKEY}" NoRepair 1
  ${GetSize} "$INSTDIR" "/S=0K" $R1 $R2 $R3
  WriteRegDWORD HKLM "${UNKEY}" EstimatedSize $R1
  CreateDirectory "$SMPROGRAMS\${NAME}"
  CreateShortCut "$SMPROGRAMS\${NAME}\${NAME} Admin.lnk" "$INSTDIR\${PROGRAM}" "open" "$INSTDIR\icon.ico" 0 SW_SHOWMINIMIZED
  CreateShortCut "$SMPROGRAMS\${NAME}\Check PRTG connection.lnk" "$INSTDIR\${PROGRAM}" "check" "$INSTDIR\icon.ico"
  CreateShortCut "$SMPROGRAMS\${NAME}\Reset admin password.lnk" "$INSTDIR\${PROGRAM}" "reset-password" "$INSTDIR\icon.ico"
  CreateShortCut "$SMPROGRAMS\${NAME}\Restore self-signed certificate.lnk" "$INSTDIR\${PROGRAM}" "restore-certificate" "$INSTDIR\icon.ico"
  DetailPrint "Setting up the service on port $Port"
  nsExec::ExecToStack '"$INSTDIR\${PROGRAM}" setup -port "$Port"'
  Pop $0
  Pop $1
  DetailPrint "$1"
  ${If} $0 != 0
    MessageBox MB_ICONSTOP "The files are installed, but the service isn't running.$\r$\n$\r$\n$1$\r$\nFix this and run the installer again." /SD IDOK
    SetErrorLevel 3
    Abort
  ${EndIf}
SectionEnd

Function un.onInit
  SetShellVarContext all
  SetRegView 64
FunctionEnd

Section "Uninstall"
  nsExec::ExecToStack '"$INSTDIR\${PROGRAM}" remove'
  Pop $0
  Pop $1
  ${If} $0 != 0
    MessageBox MB_ICONSTOP "The service couldn't be removed.$\r$\n$\r$\n$1" /SD IDOK
    SetErrorLevel 2
    Abort
  ${EndIf}
  Delete "$INSTDIR\${PROGRAM}"
  Delete "$INSTDIR\Open source licenses.txt"
  Delete "$INSTDIR\icon.ico"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
  Delete "$SMPROGRAMS\${NAME}\${NAME} Admin.lnk"
  Delete "$SMPROGRAMS\${NAME}\Check PRTG connection.lnk"
  Delete "$SMPROGRAMS\${NAME}\Reset admin password.lnk"
  Delete "$SMPROGRAMS\${NAME}\Restore self-signed certificate.lnk"
  RMDir "$SMPROGRAMS\${NAME}"
  DeleteRegKey HKLM "${UNKEY}"
  MessageBox MB_YESNO|MB_ICONQUESTION|MB_DEFBUTTON2 "Also delete your dashboards and settings? Choose No to keep them for a later installation." /SD IDNO IDNO keep
    ReadEnvStr $2 ProgramData
    ${If} $2 != ""
      Delete "$2\PRTG Dashboards\settings.json"
      Delete "$2\PRTG Dashboards\settings.json.bak"
      Delete "$2\PRTG Dashboards\settings.json.new"
      Delete "$2\PRTG Dashboards\port.txt"
      Delete "$2\PRTG Dashboards\app.log"
      Delete "$2\PRTG Dashboards\app.log.old"
      RMDir "$2\PRTG Dashboards"
    ${EndIf}
  keep:
SectionEnd
