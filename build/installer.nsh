!ifndef BUILD_UNINSTALLER
  !define MUI_FINISHPAGE_SHOWREADME ""
  !define MUI_FINISHPAGE_SHOWREADME_TEXT "创建桌面快捷方式"
  !define MUI_FINISHPAGE_SHOWREADME_FUNCTION "CreateWangjiulingDesktopShortcut"
!endif

!macro customInit
  ; 安装范围页仍保留；默认预选“所有用户”（Program Files），用户可改选“仅当前用户”。
  ; 静默安装和命令行 /currentuser 不改默认范围。
  ${IfNot} ${Silent}
  ${AndIfNot} ${isForCurrentUser}
    !insertmacro setInstallModePerAllUsers
  ${EndIf}
!macroend

!macro customPageAfterChangeDir
  ; “安装范围”页在提权后的内层安装器里会被跳过，而且它本身也会消费 MUI_PAGE_CUSTOMFUNCTION_SHOW；
  ; 所以目录页改由这里重建，确保“上一步”禁用回调真正挂到目录页上。
  !include "StrContains.nsh"
  !insertmacro skipPageIfUpdated
  !define MUI_PAGE_CUSTOMFUNCTION_SHOW WjlDisableBackButtonIfElevated
  !insertmacro MUI_PAGE_DIRECTORY
  !define MUI_PAGE_CUSTOMFUNCTION_PRE WjlInstFilesPre
  Function WjlInstFilesPre
    ${StrContains} $0 "${APP_FILENAME}" $INSTDIR
    ${If} $0 == ""
      StrCpy $INSTDIR "$INSTDIR\${APP_FILENAME}"
    ${EndIf}
  FunctionEnd
!macroend

!macro WJL_CREATE_DESKTOP_SHORTCUT
  CreateShortCut "$DESKTOP\${SHORTCUT_NAME}.lnk" "$INSTDIR\${PRODUCT_FILENAME}.exe" "" "$INSTDIR\${PRODUCT_FILENAME}.exe" 0 "" "" "${APP_DESCRIPTION}"
  ClearErrors
  WinShell::SetLnkAUMI "$DESKTOP\${SHORTCUT_NAME}.lnk" "${APP_ID}"
  System::Call 'shell32::SHChangeNotify(i 0x8000000, i 0, i 0, i 0)'
!macroend

!macro customHeader
  !ifdef UNINSTALL_FILENAME
    !undef UNINSTALL_FILENAME
  !endif
  !define UNINSTALL_FILENAME "Uninstall.exe"
  !ifndef BUILD_UNINSTALLER
  ; 只在提权后的内层安装器中禁用目录页的“上一步”，避免返回被跳过的安装范围页时直接退出。
  Function WjlDisableBackButtonIfElevated
    Push $0
    ${If} ${UAC_IsInnerInstance}
      GetDlgItem $0 $HWNDPARENT 3
      EnableWindow $0 0
    ${EndIf}
    Pop $0
  FunctionEnd

  Function CreateWangjiulingDesktopShortcut
    !insertmacro WJL_CREATE_DESKTOP_SHORTCUT
  FunctionEnd
  !endif
!macroend

!macro customInstall
  CreateShortCut "$INSTDIR\${SHORTCUT_NAME}.lnk" "$appExe" "" "$appExe" 0 "" "" "${APP_DESCRIPTION}"
  WinShell::SetLnkAUMI "$INSTDIR\${SHORTCUT_NAME}.lnk" "${APP_ID}"
  Delete "$INSTDIR\uninstallerIcon.ico"
  ; 与微信做法一致：Uninstall.exe 自身用回收桶图标，程序和功能列表条目用应用图标。
  WriteRegStr SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}" "DisplayIcon" "$appExe,0"
  WriteRegStr SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}" "InstallLocation" "$INSTDIR"
  ${If} $installMode == "all"
    SetShellVarContext current
  ${EndIf}
  Delete "$DESKTOP\${SHORTCUT_NAME}.lnk"
  Delete "$LOCALAPPDATA\${APP_INSTALLER_STORE_FILE}"
  RMDir "$LOCALAPPDATA\wangjiuling-updater"
  ${If} $installMode == "all"
    SetShellVarContext all
    Delete "$DESKTOP\${SHORTCUT_NAME}.lnk"
  ${EndIf}
  ${If} ${Silent}
    !insertmacro WJL_CREATE_DESKTOP_SHORTCUT
  ${EndIf}
!macroend

!macro customUnInstall
  ${IfNot} ${isKeepShortcuts}
    WinShell::UninstShortcut "$DESKTOP\${SHORTCUT_NAME}.lnk"
    Delete "$DESKTOP\${SHORTCUT_NAME}.lnk"
  ${EndIf}
!macroend
