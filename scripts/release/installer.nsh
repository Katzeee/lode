; Purpose: Stops any running Lode daemon before install or uninstall and manages the user PATH entry for bin\.

!macro LODE_STOP_DAEMON
  ${if} ${FileExists} "$INSTDIR\bin\lode.exe"
    nsExec::ExecToLog '"$INSTDIR\bin\lode.exe" daemon stop'
    Pop $0
  ${endif}
!macroend

!macro customInit
  !insertmacro LODE_STOP_DAEMON
!macroend

!macro customUnInit
  !insertmacro LODE_STOP_DAEMON
!macroend

!macro customInstall
  ${if} ${FileExists} "$INSTDIR\resources\scripts\update-path.ps1"
    nsExec::ExecToLog 'powershell.exe -NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File "$INSTDIR\resources\scripts\update-path.ps1" -Action add -Directory "$INSTDIR\bin"'
    Pop $0
  ${endif}
!macroend

!macro customUnInstall
  !insertmacro LODE_STOP_DAEMON
  ${if} ${FileExists} "$INSTDIR\resources\scripts\update-path.ps1"
    nsExec::ExecToLog 'powershell.exe -NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File "$INSTDIR\resources\scripts\update-path.ps1" -Action remove -Directory "$INSTDIR\bin"'
    Pop $0
  ${endif}
!macroend
