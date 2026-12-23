RL Study 0.17.0　Windows 補助アプリ

初回のみ、PCごとに Python 3.10 以降（Tkを含むWindows版）とPC版Googleドライブを用意します。
このZIPを展開し、フォルダ内でPowerShellを開き、次のコマンドを実行します。

  .\install.ps1

現在のWindowsユーザーにのみ登録します。常駐サーバーやGoogle APIキーは不要です。
FirefoxのRL Studyで「バックアップ」→「既存の RL-Study.json を選択」を押し、
補助アプリへの接続を許可してマイドライブ内の RL Study フォルダにある RL-Study.json を選びます。
初めて空のフォルダを使う場合だけ「新しい保存先を作成」を押してください。
内容を確認して「設定を保存して同期」を押します。保存先を変えると現在のデータも統合されます。

別PCでは先にGoogleドライブの同期完了を待ち、同じファイルを指定します。
RL-Study.json は識別用です。state-*.json と audio-*.wav も同じフォルダに残してください。
ファイルは平文です。自分のPC専用の非公開フォルダを使用してください。
同時に同じ内容を編集した場合は端末時刻が新しい変更を優先します。PCの時計を合わせてください。
日別ファイルは端末ごとに直近7保存日分を保持します。復元は既存データとの統合です。
お気に入りを削除しても履歴や録音ファイルは自動では完全消去されません。
同期をやめる場合は設定の「このPCのみで使用」を選択します。
登録先は HKCU\Software\Mozilla\NativeMessagingHosts\org.rlstudy.backup です。
実行ファイルは %LOCALAPPDATA%\RLStudyBackup にコピーされます。
