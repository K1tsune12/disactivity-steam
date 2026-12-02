; Installer hooks (bundle > windows > nsis > installerHooks in tauri.conf.json)

; Uninstalling removes the "Start with Windows" entry (Settings > Windows), which would
; otherwise point to the deleted exe. An update reinstalls the app in the same place, so
; there the entry is kept.
!macro NSIS_HOOK_POSTUNINSTALL
  ${If} $UpdateMode <> 1
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "Disactivity Steam"
  ${EndIf}
!macroend
