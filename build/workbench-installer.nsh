!include "nsDialogs.nsh"
!undef SHORTCUT_NAME
!define SHORTCUT_NAME "AI 视频工作台"

!macro customWelcomePage
  !define MUI_WELCOMEPAGE_TITLE "安装 AI 视频工作台"
  !define MUI_WELCOMEPAGE_TEXT "将剧本、分镜、参考资产和视频预览放在同一个工作台。$\r$\n$\r$\n首次安装请选择空间充足、可写入的非系统盘目录。升级时请退出工作台并沿用原安装目录，保留同级 data 文件夹。$\r$\n$\r$\n本地看片无需登录。安装完成后可按需添加智能体，再跟随软件内的快速入门绑定工程和网站画布。"
  !insertmacro MUI_PAGE_WELCOME
!macroend

!macro customInstallMode
  !ifndef BUILD_UNINSTALLER
    !insertmacro setInstallModePerUser
    !insertmacro GetDParameter $R7
    ${If} $perUserInstallationFolder == ""
    ${AndIf} $R7 == ""
      ${GetRoot} "$EXEDIR" $R7
      ${GetRoot} "$WINDIR" $R8
      ${If} $R7 != $R8
        StrCpy $INSTDIR "$EXEDIR\${APP_FILENAME}"
      ${EndIf}
    ${EndIf}
    Abort
  !endif
!macroend

!macro customRemoveFiles
  SetOutPath "$TEMP"
  !include "${PROJECT_DIR}\.build-cache\setup-installed-files.nsh"
  Delete "$INSTDIR\${UNINSTALL_FILENAME}"
  RMDir "$INSTDIR"
!macroend

!ifndef BUILD_UNINSTALLER
Var SetupIni
Var SetupNode
Var SetupAntigravity
Var SetupCodex
Var SetupSource
Var SetupInstall
Var SetupProgress
Var SetupStatus
Var SetupMode
Var SetupTicks
Var SetupChoices
Var SetupNext
Var SetupCancel

!macro customFinishPage
  Page custom WorkbenchEnvironmentPage WorkbenchEnvironmentLeave
  !define MUI_FINISHPAGE_RUN
  !define MUI_FINISHPAGE_RUN_TEXT "启动 AI 视频工作台"
  !define MUI_FINISHPAGE_RUN_FUNCTION WorkbenchStart
  !insertmacro MUI_PAGE_FINISH
!macroend

!macro WorkbenchComponent COMPONENT LABEL CONTROL
  ReadINIStr $1 "$SetupIni" "environment" "${COMPONENT}"
  ${If} $1 == ""
    StrCpy $1 "尚未检测"
  ${EndIf}
  ${NSD_SetText} ${CONTROL} "${LABEL} · $1"
  ReadINIStr $1 "$SetupIni" "environment" "${COMPONENT}_ready"
  ${If} $1 == "1"
    ${NSD_Uncheck} ${CONTROL}
    EnableWindow ${CONTROL} 0
  ${Else}
    EnableWindow ${CONTROL} 1
  ${EndIf}
!macroend

!macro customHeader
Function WorkbenchStart
  ${StdUtils.ExecShellAsUser} $0 "$launchLink" "open" ""
FunctionEnd

Function WorkbenchEnvironmentPage
  !insertmacro MUI_HEADER_TEXT "环境自查与组件安装" "检测当前电脑的 Node.js、Antigravity CLI 和 Codex CLI。"
  nsDialogs::Create 1018
  Pop $0
  ${If} $0 == error
    Abort
  ${EndIf}
  GetDlgItem $SetupNext $HWNDPARENT 1
  GetDlgItem $SetupCancel $HWNDPARENT 2
  GetDlgItem $0 $HWNDPARENT 3
  EnableWindow $0 0

  ${NSD_CreateLabel} 0u 0u 100% 20u "本地看片、网站授权或使用 API 无需勾选。需要 CLI 出词时再安装对应组件。"
  Pop $0
  ${NSD_CreateCheckbox} 0u 23u 100% 11u "Node.js + npm · 正在检测"
  Pop $SetupNode
  ${NSD_CreateCheckbox} 0u 38u 100% 11u "Antigravity CLI · 正在检测"
  Pop $SetupAntigravity
  ${NSD_CreateCheckbox} 0u 53u 100% 11u "Codex CLI · 正在检测"
  Pop $SetupCodex
  ${NSD_CreateLabel} 0u 68u 100% 16u "安装 Codex 时会按需补装 Node.js。所有组件也可稍后在设置中心安装。"
  Pop $0

  ${NSD_CreateDropList} 0u 85u 144u 16u ""
  Pop $SetupSource
  ${NSD_CB_AddString} $SetupSource "国内镜像源（推荐国内网络）"
  ${NSD_CB_AddString} $SetupSource "官方直连源"
  ${NSD_CB_SelectString} $SetupSource "国内镜像源（推荐国内网络）"
  ${NSD_CreateButton} 152u 84u 95u 16u "安装所选组件"
  Pop $SetupInstall
  ${NSD_OnClick} $SetupInstall WorkbenchInstallSelected

  ${NSD_CreateProgressBar} 0u 106u 100% 5u ""
  Pop $SetupProgress
  ${NSD_CreateLabel} 0u 116u 100% 23u ""
  Pop $SetupStatus

  StrCpy $SetupIni "$INSTDIR\data\.setup-status.ini"
  Delete "$SetupIni"
  StrCpy $SetupMode "probe"
  StrCpy $SetupChoices ""
  ${NSD_SetText} $SetupStatus "正在检测本机环境…"
  Call WorkbenchBusy
  ClearErrors
  Exec '"$appExe" --workbench-setup probe'
  ${If} ${Errors}
    ${NSD_SetText} $SetupStatus "无法启动环境检测。可继续完成安装。"
    Call WorkbenchIdle
  ${Else}
    ${NSD_CreateTimer} WorkbenchPoll 450
  ${EndIf}
  nsDialogs::Show
FunctionEnd

Function WorkbenchBusy
  EnableWindow $SetupNode 0
  EnableWindow $SetupAntigravity 0
  EnableWindow $SetupCodex 0
  EnableWindow $SetupSource 0
  EnableWindow $SetupInstall 0
  EnableWindow $SetupNext 0
  EnableWindow $SetupCancel 0
  StrCpy $SetupTicks 0
  SendMessage $SetupProgress ${PBM_SETPOS} 12 0
FunctionEnd

Function WorkbenchIdle
  !insertmacro WorkbenchComponent "node" "Node.js + npm" $SetupNode
  !insertmacro WorkbenchComponent "antigravity" "Antigravity CLI" $SetupAntigravity
  !insertmacro WorkbenchComponent "codex" "Codex CLI" $SetupCodex

  ${If} $SetupMode == "probe"
    ReadINIStr $1 "$SetupIni" "environment" "source"
    ${If} $1 == "official"
      ${NSD_CB_SelectString} $SetupSource "官方直连源"
    ${EndIf}
  ${EndIf}
  EnableWindow $SetupSource 1
  EnableWindow $SetupInstall 1
  EnableWindow $SetupNext 1
  EnableWindow $SetupCancel 1
  SendMessage $SetupProgress ${PBM_SETPOS} 0 0
FunctionEnd

Function WorkbenchPoll
  IntOp $SetupTicks $SetupTicks + 1
  IntOp $0 $SetupTicks % 35
  IntOp $0 $0 * 2
  SendMessage $SetupProgress ${PBM_SETPOS} $0 0
  ReadINIStr $0 "$SetupIni" "environment" "message"
  ${If} $0 != ""
    ${NSD_SetText} $SetupStatus "$0"
  ${EndIf}
  ReadINIStr $0 "$SetupIni" "environment" "state"
  ${If} $0 == "done"
  ${OrIf} $0 == "error"
    ${NSD_KillTimer} WorkbenchPoll
    Call WorkbenchIdle
    Return
  ${EndIf}
  ${If} $SetupTicks >= 150
  ${AndIf} $SetupMode == "probe"
    ${NSD_KillTimer} WorkbenchPoll
    ${NSD_SetText} $SetupStatus "环境检测超时。可继续完成安装，然后在设置中心重新自查。"
    Call WorkbenchIdle
  ${EndIf}
  ${If} $SetupTicks >= 3200
    ${NSD_KillTimer} WorkbenchPoll
    ${NSD_SetText} $SetupStatus "环境安装等待超时。可继续启动工作台并查看 data\setup.log。"
    Call WorkbenchIdle
  ${EndIf}
FunctionEnd

Function WorkbenchInstallSelected
  Pop $0
  StrCpy $SetupChoices ""
  ${NSD_GetState} $SetupNode $0
  ${If} $0 == ${BST_CHECKED}
    StrCpy $SetupChoices "node"
  ${EndIf}
  ${NSD_GetState} $SetupAntigravity $0
  ${If} $0 == ${BST_CHECKED}
    StrCpy $SetupChoices "$SetupChoices,antigravity"
  ${EndIf}
  ${NSD_GetState} $SetupCodex $0
  ${If} $0 == ${BST_CHECKED}
    StrCpy $SetupChoices "$SetupChoices,codex"
  ${EndIf}
  ${If} $SetupChoices == ""
    ${NSD_SetText} $SetupStatus "请勾选要安装的组件，或点击下一步。"
    Return
  ${EndIf}
  ${NSD_GetText} $SetupSource $0
  StrCpy $1 "mirror"
  ${If} $0 == "官方直连源"
    StrCpy $1 "official"
  ${EndIf}
  StrCpy $SetupMode "install"
  Delete "$SetupIni"
  ${NSD_SetText} $SetupStatus "开始安装所选组件…"
  Call WorkbenchBusy
  ClearErrors
  Exec '"$appExe" --workbench-setup install $1 "$SetupChoices"'
  ${If} ${Errors}
    ${NSD_SetText} $SetupStatus "无法启动环境安装。可继续完成安装。"
    Call WorkbenchIdle
  ${Else}
    ${NSD_CreateTimer} WorkbenchPoll 450
  ${EndIf}
FunctionEnd

Function WorkbenchEnvironmentLeave
  ${NSD_KillTimer} WorkbenchPoll
  Delete "$SetupIni"
FunctionEnd
!macroend
!endif
