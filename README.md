# RL Study 1.1.4 — Firefox review

## v1.1.4-rc.1

YouTube、Netflix、bilibili のシークバーに合わせて学習用の操作ボタンを表示します。字幕送り・リピート・自動停止を一列にまとめ、字幕はその上に配置します。bilibili のミニプレーヤー中は学習画面を退避し、通常表示に戻ると復帰します。

## Firefox AMO

Netflix、YouTube、bilibili の再生バー付近の RL ボタンで字幕学習を切り替えます。初期値はオンです。切り替えた状態はサイト別に Firefox 内に保存されます。字幕一覧を × で折りたたんでも字幕は残るので、停止には RL OFF を使ってください。

YouTube では広告の終了を待ち、通常の字幕を取得できない場合に動画の「文字起こしを表示」を使います。文字起こしと言語メニューのある動画が対象です。言語の切り替え中は YouTube のパネルが一時的に開きます。

bilibili 日本語版の /ja/video/ と /video/ に対応します。原文は中国語（簡体字）が初期値です。歯車から変更でき、他サイトとは別に記憶します。字幕一覧を開くと再生リストが下に移動し、狭い画面では動画の右側に一覧の幅を確保します。別配信の字幕が必要です。視聴権限やログイン状態により字幕が取得できないことがあります。プレーヤーが読み込んだ字幕を優先します。別の言語が必要な場合は字幕メニューを一時的に切り替え、元の言語に戻します。取得できない場合は動画とパートの識別子を api.bilibili.com に送信し、ログイン状態を利用して字幕一覧を調べます。字幕本体の取得時は Cookie を送信しません。

Firefox で about:debugging#/runtime/this-firefox を開き、「一時的なアドオンを読み込む」から extension/manifest.json を選択して動画タブを再読み込みします。Firefox の再起動で一時版は解除されます。

Run `node --test` for the unit tests. For the simulated player checks, install Playwright with `npm install --no-save playwright`, run `npx playwright install firefox`, then `node checks/player.cjs`. These tests mock the sites and extension messaging.

## Build

The extension directory contains the readable extension source and unchanged release assets. The two generated files are included and can be rebuilt. From this directory use Node.js 22+ with npm and Python 3.14. No accounts or API keys are needed to build.

    npm ci
    node build.cjs extension/vendor/jszip.js
    python entities.py
    python -c "import shutil; shutil.copyfile('entities.js','extension/src/entities.js'); shutil.make_archive('RL-Study-1.1.4','zip','extension')"

Compare extracted files using SHA256SUMS. ZIP metadata and ordering can differ. The only build-time downloads are the locked npm packages. No build tool runs in the extension.

## Library sources

- JSZip 3.10.2, https://registry.npmjs.org/jszip/-/jszip-3.10.2.tgz and https://github.com/Stuk/jszip/tree/v3.10.2/lib . The readable browser bundle starts at lib/index.js. The upstream distribution includes a string-compiling setImmediate polyfill. The build uses schedule.mjs with function-only MessageChannel tasks, native promises and a browser stub for unused Node streams. The source packages remain unchanged. esbuild 0.25.12, https://github.com/evanw/esbuild/tree/v0.25.12 .
- Pako 1.0.11, https://registry.npmjs.org/pako/-/pako-1.0.11.tgz and https://github.com/nodeca/pako/tree/1.0.11 . Included by JSZip.
- pinyin-pro 3.29.5, https://registry.npmjs.org/pinyin-pro/-/pinyin-pro-3.29.5.tgz , dist/index.js packaged as vendor/pinyin.js. Source https://github.com/zh-lx/pinyin-pro/tree/v3.29.5 .
- sql.js 1.13.0, https://registry.npmjs.org/sql.js/-/sql.js-1.13.0.tgz , dist/sql-wasm.js and dist/sql-wasm.wasm for local Anki SQLite files. Source https://github.com/sql-js/sql.js/tree/v1.13.0 .
- entities.py serializes the HTML named character reference data from Python html.entities.html5 into a null-prototype table. Source https://github.com/python/cpython/blob/3.14/Lib/html/entities.py .

## Data flow and testing

The required categories are browsingActivity and websiteContent. The extension uses video URLs, identifiers and caption requests with YouTube, Netflix, Bilibili and their caption delivery hosts. YouTube translation is requested through its caption service. Netflix and Bilibili machine translation is opt-in via the settings selector and sends subtitle text and language codes to the user's local LibreTranslate server at http://127.0.0.1:5000/translate. No analytics or developer backend. Favorites, media, preferences and conversion history are local. Export opens source videos for playback and produces an APKG locally. Recorded media availability depends on the browser and content restrictions.

Open a captioned YouTube video. Select English or Chinese and a target language in the gear menu. Check captions, pinyin, vocabulary, star, saved list and AP. The arrow opens the local library. Select a saved phrase with Japanese translation and export. Netflix requires an account. No Netflix credentials are needed for the YouTube flow.

Optional local backup

On Windows the optional nativeMessaging host org.rlstudy.backup writes local snapshots and WAV files to a user-selected directory. No Google API or OAuth is used. The user may sync that directory using desktop file sync software. Select local-only to skip native messaging. The separate native-helper directory is included only for review, not packaged into the Firefox extension. It uses Python 3.10+ with tkinter. Installation registers an HKCU Firefox NativeMessagingHosts key. See native-helper/README.txt.
