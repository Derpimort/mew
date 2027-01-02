; MEW's Windows setup in one click (task 291).
;
; Tauri includes this file (bundle.windows.nsis.installerHooks) at the top of its NSIS
; template, ahead of the pages and the language macros. Read against the template of
; @tauri-apps/cli 2.13.1 (crates/tauri-bundler/src/bundle/windows/nsis/installer.nsi);
; read it again when the CLI moves, since everything below leans on its passive mode.
;
;  1. A plain double-click takes the template's own passive path: every wizard page is
;     skipped (the template's SkipIfPassive) and only the progress window shows, closing
;     itself when done. The updater's runs (/P /UPDATE, and /R to restart) and silent
;     runs (/S) are left exactly as the template runs them.
;  2. MEW opens when it is done, once, as the user who ran setup.
;  3. An open MEW is never closed without asking, and it is asked about once, at the
;     start, before anything is removed or copied: the per-user copy, and the MSI's copy
;     in Program Files when there is one, since setup removes that too. Cancel quits
;     setup with nothing left on screen; OK closes MEW and setup goes on. An update is
;     the exception: MEW closed itself before the updater ran the installer. Passive, the
;     template's own checks inside the install close a running MEW by force, so around
;     them the passive flag is off, and a MEW opened again after the start is asked about
;     there too.
;  4. The uninstall page says what stays, and the prompt's words are plain (English.nsh).
;     The uninstaller's own check reads the same strings, so they fit both.

; (1) The Modern UI's hook for code that runs as the window comes up, before the first
; page. It must be defined before the pages and the language macros, as here.
!define MUI_CUSTOMFUNCTION_GUIINIT MewOneClick

; (4) The uninstall confirm page's top text: a Modern UI page setting that only that page
; reads (it takes its default only when none is defined). English, as the installer is.
; The box is the template's "Delete the application data", unticked unless asked for;
; it deletes the two app-data folders and never Documents\MEW.
!define MUI_UNCONFIRMPAGE_TEXT_TOP "MEW will be removed from this computer. Your week and settings stay unless you tick the box below, and your backups in Documents\MEW always stay."

; The function and the variables use the template's own variables ($PassiveMode,
; $InstallerArgs), which it declares after including this file. This hook is inserted at
; the top level after those declarations, just before the finish page, so they live here.
!macro NSIS_HOOK_PREFINISHPAGE
  Var MewOneClickRun ; 1 when this run is a double-click that (1) made passive
  Var MewPassive     ; the passive flag, put aside around the running-app check (3)
  Var MewArg

  Function MewOneClick
    ; (3)
    ${If} $UpdateMode <> 1
      Call MewAskFirst
    ${EndIf}
    ${If} $PassiveMode <> 1
      StrCpy $PassiveMode 1
      ; (2) a run that asked for the restart itself (/R) is started by the template
      ClearErrors
      ${GetOptions} $InstallerArgs "/R" $MewArg
      ${If} ${Errors}
        StrCpy $MewOneClickRun 1
      ${EndIf}
    ${EndIf}
  FunctionEnd

  ; (3) The one question, as the window comes up: before the template's reinstall step runs
  ; the installed uninstaller (the same version) or the MSI's, or the install copies
  ; anything. It is the template's own check (process.nsh, CheckIfAppIsRunning, at 2.13.1)
  ; with two changes. It also registers the MSI's copy, which the template's check never
  ; looks at. And its ending: that check, inside the install, ends a Cancel with Abort,
  ; which leaves an "aborted" window waiting, while here Cancel quits setup with nothing
  ; changed. OK closes MEW the same way (the restart manager, forced), so the checks after
  ; this one find it closed. A failure to close it says why and quits, as the template's
  ; words do. Setup's own window is not shown yet, so the box has no taskbar button:
  ; MB_TOPMOST keeps it above every other window, MEW's included.
  Function MewAskFirst
    Push $0
    Push $1
    Push $2
    Push $3
    !insertmacro RestartManager_StartSession $RestartManagerSession
    ${If} $RestartManagerSession != ""
      ; writes its result to $0
      !insertmacro RestartManager_RegisterFile $RestartManagerSession "$INSTDIR\${MAINBINARYNAME}.exe"
      ${If} $0 = 0
        ; The MSI's copy: the folder it writes per machine (the WiX template's InstallDir,
        ; HKMU, so HKLM; .onInit already set the 64-bit view). The reinstall step removes
        ; that install, so a MEW open from it is asked about here too. This registration's
        ; result is not read (RmGetList below writes $0 again): if it fails, the MSI's copy
        ; is left to msiexec's removal, as before this change.
        ReadRegStr $1 HKLM "Software\${MANUFACTURER}\${PRODUCTNAME}" "InstallDir"
        ${If} $1 != ""
          StrCpy $2 $1 1 -1
          ${If} $2 == "\"
            StrCpy $1 $1 -1
          ${EndIf}
          ${If} $1 != $INSTDIR
          ${AndIf} ${FileExists} "$1\${MAINBINARYNAME}.exe"
            !insertmacro RestartManager_RegisterFile $RestartManagerSession "$1\${MAINBINARYNAME}.exe"
          ${EndIf}
        ${EndIf}
        System::Call 'RSTRTMGR::RmGetList(p $RestartManagerSession, *i .r1, *i .r2, p 0, *i .r3) i .r0'
        ${If} $0 = ${ERROR_MORE_DATA}
          IntOp $0 $3 & ${RmRebootReasonPermissionDenied}
          ${If} $0 <> 0
            !insertmacro MewTellAndQuit noPermissionToCloseApp
          ${EndIf}
          nsis_tauri_utils::StrReplace "$(appRunningOkKill)" "{{product_name}}" "${PRODUCTNAME}"
          Pop $MewArg
          MessageBox MB_OKCANCEL|MB_TOPMOST $MewArg IDOK mew_close
          !insertmacro RestartManager_EndSession $RestartManagerSession
          Quit
          mew_close:
          System::Call 'RSTRTMGR::RmShutdown(p $RestartManagerSession, i ${RmForceShutdown}, p 0) i .r0'
          ${If} $0 <> 0
            !insertmacro MewTellAndQuit failedToKillApp
          ${EndIf}
        ${EndIf}
      ${EndIf}
      !insertmacro RestartManager_EndSession $RestartManagerSession
    ${EndIf}
    Pop $3
    Pop $2
    Pop $1
    Pop $0
  FunctionEnd
!macroend

; (3) Shows one of the template's strings about an open MEW (English.nsh has MEW's words for
; them), then quits setup: used only as the window comes up, before anything has changed.
!macro MewTellAndQuit langString
  nsis_tauri_utils::StrReplace "$(${langString})" "{{product_name}}" "${PRODUCTNAME}"
  Pop $MewArg
  MessageBox MB_ICONSTOP|MB_TOPMOST $MewArg
  !insertmacro RestartManager_EndSession $RestartManagerSession
  Quit
!macroend

; (3) Right before the template's running-app check in the install section: it asks only
; when MEW was opened again after the question at the start.
!macro NSIS_HOOK_PREINSTALL
  StrCpy $MewPassive $PassiveMode
  ${If} $UpdateMode <> 1
    StrCpy $PassiveMode 0
  ${EndIf}
!macroend

!macro NSIS_HOOK_POSTINSTALL
  StrCpy $PassiveMode $MewPassive
  ; Passive, the template makes the desktop shortcut just before this hook; with the
  ; flag put aside it could not, so it is made here (the call itself skips an update
  ; and /NS).
  ${If} $PassiveMode = 1
  ${AndIf} $UpdateMode <> 1
    Call CreateOrUpdateDesktopShortcut
  ${EndIf}
  ; (2)
  ${If} $MewOneClickRun = 1
    nsis_tauri_utils::RunAsUser "$INSTDIR\${MAINBINARYNAME}.exe" ""
  ${EndIf}
!macroend

; (3) The same in the uninstaller, whose own check runs right after this hook: the
; template's reinstall step runs the installed uninstaller with /P for the same version.
!macro NSIS_HOOK_PREUNINSTALL
  StrCpy $MewPassive $PassiveMode
  ${If} $UpdateMode <> 1
    StrCpy $PassiveMode 0
  ${EndIf}
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  StrCpy $PassiveMode $MewPassive
!macroend
