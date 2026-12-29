; Tiscord Windows Installer visual polish (NSIS MUI2 + Windows 11 DWM styling).
; Included by Tauri's generated installer.nsi right after TAURIDIR is defined.

!define MUI_HEADERIMAGE_RIGHT
!define MUI_BGCOLOR "FFFFFF"
!define MUI_TEXTCOLOR "181A24"
!define MUI_INSTFILESPAGE_PROGRESSBAR "smooth"

!define MUI_WELCOMEPAGE_TITLE_3LINES
!define MUI_WELCOMEPAGE_TITLE "Welcome to Tiscord"
!define MUI_WELCOMEPAGE_TEXT "Fast, sovereign voice, video, and post-quantum encrypted chat.$\r$\n$\r$\nClick Next to install Tiscord for your account. Your servers, voice settings, and encrypted keys stay right where you left them."

!define MUI_FINISHPAGE_TITLE_3LINES
!define MUI_FINISHPAGE_TITLE "Tiscord is Ready"
!define MUI_FINISHPAGE_TEXT "Tiscord has been installed on your computer.$\r$\n$\r$\nClick Finish to launch Tiscord and join your servers."
!define MUI_FINISHPAGE_RUN_TEXT "Launch Tiscord"

!define MUI_CUSTOMFUNCTION_GUIINIT TiscordGuiInit
!define MUI_CUSTOMFUNCTION_UNGUIINIT un.TiscordGuiInit

ShowInstDetails hide
ShowUninstDetails hide

Function TiscordGuiInit
  ; Apply Windows 11 rounded corners (DWMWCP_ROUND = 2) and Tiscord indigo border (#5865F2 -> BGR 0x00F26558).
  ; Safely ignored on Windows 10 and older systems where these DWM attributes do not exist.
  System::Call 'dwmapi::DwmSetWindowAttribute(p $HWNDPARENT, i 33, *i 2, i 4)'
  System::Call 'dwmapi::DwmSetWindowAttribute(p $HWNDPARENT, i 34, *i 0x00F26558, i 4)'
FunctionEnd

Function un.TiscordGuiInit
  System::Call 'dwmapi::DwmSetWindowAttribute(p $HWNDPARENT, i 33, *i 2, i 4)'
FunctionEnd

!macro NSIS_HOOK_PREFINISHPAGE
  BrandingText "Tiscord"
!macroend
