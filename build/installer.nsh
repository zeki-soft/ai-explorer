; エクスプローラーの右クリックメニューに「Claude Explorer で開く」を追加する。
; ユーザー単位のインストールなので、管理者権限を必要としない HKCU に登録する。
; フォルダー本体と背景の両方で正しいパスが得られる %V を使う。
; Windows 11 の従来形式の項目は「その他のオプションを確認」に表示される。

!macro customInstall
  WriteRegStr HKCU "Software\Classes\Directory\shell\ClaudeExplorer" "" "Open in Claude Explorer"
  WriteRegStr HKCU "Software\Classes\Directory\shell\ClaudeExplorer" "Icon" "$INSTDIR\${APP_EXECUTABLE_FILENAME},0"
  WriteRegStr HKCU "Software\Classes\Directory\shell\ClaudeExplorer\command" "" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" --open "%V"'

  WriteRegStr HKCU "Software\Classes\Directory\Background\shell\ClaudeExplorer" "" "Open in Claude Explorer"
  WriteRegStr HKCU "Software\Classes\Directory\Background\shell\ClaudeExplorer" "Icon" "$INSTDIR\${APP_EXECUTABLE_FILENAME},0"
  WriteRegStr HKCU "Software\Classes\Directory\Background\shell\ClaudeExplorer\command" "" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" --open "%V"'
!macroend

!macro customUnInstall
  ; コマンドのサブキーも含めて削除する。
  DeleteRegKey HKCU "Software\Classes\Directory\shell\ClaudeExplorer"
  DeleteRegKey HKCU "Software\Classes\Directory\Background\shell\ClaudeExplorer"
!macroend
