# TI AUTOMATION STUDIO ｜ Threads運用管理

**既存サイトとは別に運用する、無料枠優先のThreads投稿管理ツールです。**

内容：投稿の作成・編集、下書き、予約投稿、すぐ投稿、一括下書き登録、投稿履歴、CSV出力、投稿別反応の取得、Metaログイン、認証情報の自動更新、二重投稿の抑止。

> 2026-11-24 時点の初版です。ソースとローカルの模擬API試験は済んでいますが、実Metaアカウントへの投稿とCloudflare本番デプロイは未実施です。

## 準備するもの

- Cloudflareアカウント（**Workers Free / D1 Free**を使用すること）
- Meta開発者アプリ（Threads APIユースケースを設定）
- Threadsアカウントと、自分自身へのThreadsテスター権限（Metaが要求する場合）
- PCのNode.js 20以上

**APIキーだけでは投稿できません。** Metaアプリの「Threads App ID」「Threads App Secret」と、対象アカウントが許可したユーザーアクセストークンが必要です。アクセストークンはツール内のMetaログイン画面から取得・暗号化保存します。

## 1. ファイルを展開

ZIPを解凍し、フォルダを開いてターミナルで以下を実行します。

```powershell
npm install
npx wrangler login
```

## 2. 無料D1データベースを作成

```powershell
npx wrangler d1 create ti-threads-db
```

表示された `database_id` を `wrangler.toml` の `REPLACE_WITH_D1_DATABASE_ID` と入れ替えます。

```powershell
npm run db:remote
```

すでにD1データベースを持っている場合、Cloudflareアカウントの無料上限にも注意してください。

## 3. 秘密情報を設定

以下のコマンドを1行ずつ実行し、その都度値を入力してください。入力内容をGitHubに置かないでください。

```powershell
npx wrangler secret put ADMIN_PASSWORD
npx wrangler secret put SESSION_SECRET
npx wrangler secret put TOKEN_ENCRYPTION_SECRET
npx wrangler secret put THREADS_APP_ID
npx wrangler secret put THREADS_APP_SECRET
```

- `ADMIN_PASSWORD`: 管理画面専用の強いパスワード。
- `SESSION_SECRET`: ランダムな長い秘密文字列（64文字以上を推奨）。
- `TOKEN_ENCRYPTION_SECRET`: セッションとは別のランダムな長い秘密文字列。**後で失うと保存済みMetaトークンは復号できなくなります**。
- `THREADS_APP_ID`: MetaのThreads App ID。
- `THREADS_APP_SECRET`: MetaのThreads App Secret。

`TOKEN_ENCRYPTION_SECRET` と `SESSION_SECRET` に同じ値を使わないでください。

## 4. 公開してMeta側のURLを設定

```powershell
npm run deploy
```

公開時に表示されたURL（例 `https://ti-threads-studio.<your-account>.workers.dev`）を控え、Meta開発者のThreads API設定へ次を登録します。

```text
https://ti-threads-studio.<your-account>.workers.dev/auth/callback
```

※上記は例。**実際に発行されたURLと完全一致**させてください。HTTPではなくHTTPSで登録します。

Meta側で最低限必要な権限：

- `threads_basic`
- `threads_content_publish`
- `threads_manage_insights`（投稿分析を使う場合）

自分のアカウントをMetaアプリのテスターとして利用する場合は、招待の承認が必要になる場合があります。第三者に提供する場合は審査が必要になることがあります。

## 5. 最初のログイン・接続

1. 公開した管理画面のURLをブラウザーで開く。
2. `ADMIN_PASSWORD` でログインする。
3. 設定画面の「Metaアカウントと接続する」を押す。
4. Meta公式画面で権限を許可する。
5. 下書きを登録し、日時（日本時間）を指定して予約する。

## 6. 毎日の運用

- ChatGPTで投稿案を作る。
- 「一括登録」に `---` 区切りで貼り付け、下書き保存する。
- 下書きを見直して、予約日時・話題・リンクを設定する。
- ツールが5分ごとに予約を確認し、Meta公式APIへ投稿する。
- 返信・交流はThreads公式アプリで自分の言葉で行う。
- 週に1回「投稿分析」とサイトのアクセス解析を確認する。

**注意：サイトURLの計測用リンクは500文字の投稿上限に含まれます。**

## 7. 安全対策

- 管理画面のパスワードをサーバー側で検証し、署名付きログインCookieを利用。
- MetaアクセストークンはAES-GCMで暗号化してD1に保存。ブラウザーへは返しません。
- 投稿処理前に状態を確保し、同時実行で同じ投稿を処理しないようにしています。
- Metaへの**公開操作**で通信が切れた場合は「公開確認が必要」にして自動再投稿しません。
- 画像は外部から取得できる公開HTTPS画像URLだけを扱います。画像そのもののアップロード機能は初版にはありません。
- 定期処理は予約投稿1件ずつ処理。瞬間的な大量投稿を避けます。
- 連携解除をしても既存の投稿履歴は消しません。

## 8. テスト

```powershell
npm test
npm run check
```

Node.js標準テストで、ログイン、認証・暗号化、投稿準備、投稿、公開の失敗、二重送信防止、予約実行、取得結果等を確認します。Meta APIは模擬応答で検証するため、認証権限や本番APIの動作は実アカウント接続後に別途確認してください。

## 9. どこから読むか

- `docs/Threads運用調査_20261124.md`: 集客方針・競合運用の参考・90日計画
- `docs/無料運用と制約.md`: 無料の条件・制限・落とし穴
- `docs/運用と効果測定.md`: 計測と毎週の改善方法
- `samples/初月投稿20本_企画と原稿.md`: 投稿の候補と誘導先
- `samples/一括登録用_初月20本.txt`: 画面へそのまま貼り付ける原稿

## 10. 注意事項

**Cloudflare Workers FreeとD1 Freeを選んでいる間は、無料枠超過時に処理が失敗し、勝手に有料枠へ切り替わる作りにはしていません。** ただし、アカウント自体が有料プランであったり、他サービスの有料契約がある場合は、その契約の請求条件が優先されます。Cloudflareの制限やMetaのAPI仕様は変わることがあります。

この管理画面は公開Webサイトとは別のWorkerです。既存の `TI-06/ti-automation-studio` のコードには一切変更を加えていません。

## Cloudflare・GitHub自動デプロイ

GitHubにソースを登録し、Cloudflare Workers側で初回セットアップする場合は、[Cloudflare初回設定（GitHub自動反映）](docs/Cloudflare導入_初回設定.md)を参照してください。


Threads認証時に「URLはブロックされています（1349168）」と出る場合：[OAuth設定の確認手順](docs/OAuth_エラー1349168.md)

OAuth交換で「Session key invalid」が出た場合：[トークン交換エラーの調査と修正](docs/OAuth_Session_key_invalid.md)
