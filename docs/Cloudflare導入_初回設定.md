# Cloudflare初回設定（GitHub自動反映）

このリポジトリは **Cloudflare Workers Free + D1 Free** を前提にしています。既存の TI AUTOMATION STUDIO のサイトとは別の Worker として公開します。ソース登録済みですが、Cloudflareとの接続・Metaの実アカウント投稿は未実施です。

## 1. D1を作成

1. [Cloudflareダッシュボード](https://dash.cloudflare.com/)で **Storage & Databases → D1** を開く（メニュー名は更新される場合があります）。
2. データベース名を `ti-threads-db` にして作成し、表示された **Database ID（UUID）** をコピー。
3. GitHubの `wrangler.toml` にある `REPLACE_WITH_D1_DATABASE_ID` を、取得したUUIDで置換する。
4. SQL初期化は、PCでこのリポジトリを取得して下記を一度実行する。

```powershell
npm install
npx wrangler login
npm run db:remote
```

`db:remote` は `migrations/0001_init.sql` を本番D1へ適用します。**実行前に接続先データベース名・IDを確認**してください。ターミナル操作ができない場合、D1 Consoleから初期SQLを手動実行する方法もありますが、以後のマイグレーション履歴管理のため上記の方法を推奨します。

## 2. CloudflareとGitHubを接続

1. Cloudflare → **Workers & Pages** から、Gitリポジトリを使って新しい **Worker** を作成。
2. GitHubリポジトリ `TI-06/ti-threads-studio` を選択。
3. Worker名を **`ti-threads-studio`** に設定（`wrangler.toml` の `name` と一致させる）。
4. 本番ブランチは `main`、ルートディレクトリは `/`。
5. ビルドコマンド：`npm test && npm run check`。デプロイコマンド：`npm run deploy`。
6. 初回デプロイを実行。以後は `main` に変更を反映すると自動デプロイされます。

Cloudflare公式： https://developers.cloudflare.com/workers/ci-cd/builds/git-integration/github-integration/

## 3. 秘密情報を登録

Workerの **Settings → Variables and Secrets → Add** から、次の項目をすべて **Secret** で設定します。ソース・GitHubのIssue・チャットには値を貼らないでください。

| Secret名 | 設定する値 |
|---|---|
| `ADMIN_PASSWORD` | 管理画面の長く強いパスワード |
| `SESSION_SECRET` | 64文字以上を推奨するランダム文字列 |
| `TOKEN_ENCRYPTION_SECRET` | 上記とは異なるランダム文字列。紛失すると保存済みMetaトークンは復元不可 |
| `THREADS_APP_ID` | Meta開発者画面のThreads App ID |
| `THREADS_APP_SECRET` | Meta開発者画面のThreads App Secret |

Secretsは登録後にWorkerへ反映（Deploy）してください。

Cloudflare公式： https://developers.cloudflare.com/workers/configuration/secrets/

## 4. MetaのThreads認証

実際のWorker URLが確定したら、Meta開発者画面のリダイレクトURIへ正確に登録します。

```text
https://ti-threads-studio.<実際のサブドメイン>.workers.dev/auth/callback
```

必要な権限：`threads_basic`, `threads_content_publish`, `threads_manage_insights`（分析する場合）。

管理画面へログインし、「Metaアカウントと接続する」から認可します。**アプリIDやSecretをブラウザー上の投稿欄へ貼る必要はありません。**

## 5. 動作確認

- 管理画面へログインできる
- Meta連携済みアカウントが表示される
- 下書き登録、編集、削除ができる
- 1件だけ即時投稿してThreadsアプリ上で確認する
- 1件だけ予約し、予約時刻後の自動公開を確認する（Cronは5分ごと）
- 投稿履歴と分析値を確認する
- 通信エラー時に同じ投稿が重複しないか確認する

## 6. 無料運用の注意

- Workers/D1の無料枠内で運用します。Cloudflareアカウントで有料プランに変更しないでください。
- 無料枠・Threads API制限を超えた場合は動作が止まる可能性があります。完全無制限を保証するものではありません。
- `wrangler.toml` にAPI Secretや管理パスワードを書かないでください。
- Meta連携が終わるまでは、実Threadsへの投稿は行いません。

**GitHubがつながっただけではCloudflareは公開されません。** D1・GitHub連携・Secrets設定・Meta認証の完了が必要です。
