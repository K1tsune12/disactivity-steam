; Installer hooks (bundle > windows > nsis > installerHooks in tauri.conf.json)

; Uninstalling removes the "Start with Windows" entry (Settings > Windows), which would
; otherwise point to the deleted exe. Only this install's entry: one set by a portable copy
; points elsewhere and is kept. An update reinstalls the app in the same place, so there
; the entry is kept too.
!macro NSIS_HOOK_POSTUNINSTALL
  ${If} $UpdateMode <> 1
    Push $0
    Push $1
    Push $2
    ReadRegStr $0 HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "Disactivity Steam"
    ; The entry is "<install folder>\<exe>" --autostart, quotes included
    StrCpy $1 '"$INSTDIR\'
    StrLen $2 $1
    StrCpy $2 $0 $2
    ${If} $2 == $1
      DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "Disactivity Steam"
    ${EndIf}
    Pop $2
    Pop $1
    Pop $0
  ${EndIf}
!macroend
