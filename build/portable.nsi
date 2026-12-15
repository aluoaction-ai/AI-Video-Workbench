!include "FileFunc.nsh"
SetCompressor /FINAL lzma
CRCCheck on
AutoCloseWindow true
RequestExecutionLevel user
SilentInstall silent

Section
  CreateDirectory "$EXEDIR\data\runtime-cache"
  ClearErrors
  GetTempFileName $0 "$EXEDIR\data\runtime-cache"
  IfErrors launch_failed
  Delete "$0"
  ClearErrors
  SetOutPath "$0"
  IfErrors launch_failed
  File /r "${APP_DIR_64}\*.*"
  IfErrors extract_failed
  ${GetParameters} $1
  ClearErrors
  ExecWait '"$0\${PRODUCT_FILENAME}.exe" --workbench-portable-root "$EXEDIR\." $1' $2
  IfErrors extract_failed
  SetErrorLevel $2
  SetOutPath "$EXEDIR"
  RMDir /r "$0"
  Goto finished

extract_failed:
  SetOutPath "$EXEDIR"
  RMDir /r "$0"
launch_failed:
  MessageBox MB_OK|MB_ICONSTOP "AI Video Workbench could not start. Choose a writable folder for the portable EXE."
  SetErrorLevel 1
finished:
SectionEnd
