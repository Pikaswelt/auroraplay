; Custom AuroraPlay NSIS Installer Branding
!macro customHeader
  !define MUI_WELCOMEPAGE_TITLE "Willkommen bei AuroraPlay"
  !define MUI_WELCOMEPAGE_TEXT "Dieser Assistent installiert AuroraPlay — deinen schnellen, einheitlichen Desktop-Launcher für Steam, Epic Games & eigene PC-Spiele.$\r$\n$\r$\n• Automatische Bibliotheks-Erkennung (Steam & Epic)$\r$\n• Live-Spielzeit-Tracking für alle Spiele$\r$\n• Animierte Video-Hintergründe & Controller-Support$\r$\n$\r$\nKlicke auf Weiter, um fortzufahren."
  !define MUI_FINISHPAGE_TITLE "AuroraPlay ist einsatzbereit!"
  !define MUI_FINISHPAGE_TEXT "AuroraPlay wurde erfolgreich installiert.$\r$\n$\r$\nDu kannst deine Steam-, Epic- und eigenen Spiele ab sofort direkt über AuroraPlay starten."
!macroend

!macro customInstall
  ; Register clean AppUserModelID for Windows taskbar & notifications
  WriteRegStr HKCU "Software\Classes\AppUserModelId\com.auroraplay.launcher" "DisplayName" "AuroraPlay"
!macroend

!macro customUnInstall
  DeleteRegKey HKCU "Software\Classes\AppUserModelId\com.auroraplay.launcher"
!macroend
