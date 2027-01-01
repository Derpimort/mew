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
;  3. An open MEW is never closed without asking. Passive, the template closes a running
;     MEW by force; so around its running-app check the passive flag is off, and that
;     check asks OK or Cancel, as the wizard did. An update is the exception: MEW closed
;     itself before the updater ran the installer.
;  4. The uninstall page says what stays.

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
!macroend

; (3) Right before the template's running-app check in the install section.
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

; (3) The same in the uninstaller, whose own check runs right after this hook. The
; template's reinstall step runs the installed uninstaller with /P, so this is the one that
; asks when a same-version setup finds MEW open.
!macro NSIS_HOOK_PREUNINSTALL
  StrCpy $MewPassive $PassiveMode
  ${If} $UpdateMode <> 1
    StrCpy $PassiveMode 0
  ${EndIf}
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  StrCpy $PassiveMode $MewPassive
!macroend
