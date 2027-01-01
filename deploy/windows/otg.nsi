; O instalador do Windows, montado no Linux por scripts/windows.sh. Instala só para a pessoa, sem administrador; quem pede permissão é o
; WSL da Microsoft, quando ele ainda não existe.
Unicode true
!include MUI2.nsh
Name "Project OTG"
OutFile "${SAIDA}"
InstallDir "$LOCALAPPDATA\Programs\ProjectOTG"
RequestExecutionLevel user
; A caixa já vem comprimida.
SetCompress off
ShowInstDetails show
VIProductVersion "${VERSAO}.0"
VIAddVersionKey /LANG=0 "ProductName" "Project OTG"
VIAddVersionKey /LANG=0 "FileDescription" "Project OTG"
VIAddVersionKey /LANG=0 "FileVersion" "${VERSAO}"
VIAddVersionKey /LANG=0 "LegalCopyright" "AGPL-3.0"
!define MUI_ICON "${RAIZ}/webapp/public/favicon.ico"
!define MUI_UNICON "${RAIZ}/webapp/public/favicon.ico"
!define PS '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy Bypass'
!define MUI_FINISHPAGE_RUN
!define MUI_FINISHPAGE_RUN_FUNCTION Abrir
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_LICENSE "${RAIZ}/LICENSE"
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"
!insertmacro MUI_LANGUAGE "PortugueseBR"
!insertmacro MUI_LANGUAGE "Spanish"
!insertmacro MUI_LANGUAGE "French"
LangString DESLIGAR ${LANG_ENGLISH} "Turn off Project OTG"
LangString DESLIGAR ${LANG_PORTUGUESEBR} "Desligar o Project OTG"
LangString DESLIGAR ${LANG_SPANISH} "Apagar Project OTG"
LangString DESLIGAR ${LANG_FRENCH} "Arrêter Project OTG"
LangString APAGA ${LANG_ENGLISH} "This also deletes what is inside the box: account, conversations and projects that are only there. Continue?"
LangString APAGA ${LANG_PORTUGUESEBR} "Isto também apaga o que está dentro da caixa: a conta, as conversas e os projetos que só existem nela. Continuar?"
LangString APAGA ${LANG_SPANISH} "Esto también borra lo que hay dentro de la caja: la cuenta, las conversaciones y los proyectos que solo existen en ella. ¿Continuar?"
LangString APAGA ${LANG_FRENCH} "Cela supprime aussi ce que contient la boîte : le compte, les conversations et les projets qui n'existent que là. Continuer ?"
!define REGISTRO "Software\Microsoft\Windows\CurrentVersion\Uninstall\ProjectOTG"

Function Abrir
  Exec '${PS} -File "$INSTDIR\otg.ps1" ligar'
FunctionEnd

Section
  SetOutPath "$INSTDIR"
  File "${RAIZ}/deploy/windows/otg.ps1"
  File "${RAIZ}/LICENSE"
  File /oname=otg.ico "${RAIZ}/webapp/public/favicon.ico"
  File /oname=caixa.tar.gz "${CAIXA}"
  WriteUninstaller "$INSTDIR\desinstalar.exe"
  CreateDirectory "$SMPROGRAMS\Project OTG"
  CreateShortcut "$SMPROGRAMS\Project OTG\Project OTG.lnk" "$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" '-NoProfile -ExecutionPolicy Bypass -WindowStyle Minimized -File "$INSTDIR\otg.ps1" ligar' "$INSTDIR\otg.ico"
  CreateShortcut "$SMPROGRAMS\Project OTG\Terminal.lnk" "$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" '-NoProfile -ExecutionPolicy Bypass -File "$INSTDIR\otg.ps1" terminal' "$INSTDIR\otg.ico"
  CreateShortcut "$SMPROGRAMS\Project OTG\$(DESLIGAR).lnk" "$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" '-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "$INSTDIR\otg.ps1" desligar' "$INSTDIR\otg.ico"
  ; Volta com o Windows, sem abrir janela.
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "ProjectOTG" '${PS} -WindowStyle Hidden -File "$INSTDIR\otg.ps1" ligar -Calado'
  WriteRegStr HKCU "${REGISTRO}" "DisplayName" "Project OTG"
  WriteRegStr HKCU "${REGISTRO}" "DisplayVersion" "${VERSAO}"
  WriteRegStr HKCU "${REGISTRO}" "DisplayIcon" "$INSTDIR\otg.ico"
  WriteRegStr HKCU "${REGISTRO}" "UninstallString" '"$INSTDIR\desinstalar.exe"'
  WriteRegStr HKCU "${REGISTRO}" "QuietUninstallString" '"$INSTDIR\desinstalar.exe" /S'
SectionEnd

Section "Uninstall"
  MessageBox MB_YESNO|MB_ICONEXCLAMATION "$(APAGA)" /SD IDYES IDYES seguir
  Abort
  seguir:
  ExecWait '${PS} -WindowStyle Hidden -File "$INSTDIR\otg.ps1" desinstalar -Calado'
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "ProjectOTG"
  DeleteRegKey HKCU "${REGISTRO}"
  RMDir /r "$SMPROGRAMS\Project OTG"
  RMDir /r "$LOCALAPPDATA\ProjectOTG"
  Delete "$INSTDIR\otg.ps1"
  Delete "$INSTDIR\LICENSE"
  Delete "$INSTDIR\otg.ico"
  Delete "$INSTDIR\caixa.tar.gz"
  Delete "$INSTDIR\desinstalar.exe"
  RMDir "$INSTDIR"
SectionEnd
