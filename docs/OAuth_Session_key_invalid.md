# Meta認証エラー「Session key invalid」の調査・対応

## 状況

Metaへのリダイレクトが許可され、管理画面で「Threadsと接続」を押した後、以下のエラーが発生した。

- `Meta API: Session key invalid. This could be because the session key has an incorrect format, or because the user has revoked this session (HTTP 400)`

このエラー文だけでは、認証コード→短期トークン、短期→長期、アカウント取得の**どの段階で失敗したかは断定できない**。

## 今回の修正

- `GET https://graph.threads.net/access_token` に `grant_type=th_exchange_token`、`client_secret`、短期トークンの `access_token` を送るよう変更
- 長期トークン更新時にも `access_token` を渡すよう統一
- 認証エラー時に「認証コードから短期トークンを取得」「短期トークンから長期トークンに交換」「Threadsアカウント情報を取得」のいずれかを明示
- トークン／認証コードをエラー本文へ出さないことをテスト

## 新コードのデプロイ後、再接続してエラー段階を確認

1. Cloudflareの `ti-threads-studio` のデプロイが最新のGitHubコミットになっているか確認。
2. 管理画面にログインし、「Metaアカウントと接続する」を再実行。
3. 再び失敗した場合は、エラー先頭の**日本語の段階名のみ**を報告。認証コードやトークンを送信しない。

## 原因候補

- Cloudflareの `THREADS_APP_SECRET` がMeta開発者画面に表示される**Threads App Secret**と一致しない。通常のMeta App Secretとは異なる。
- Threads App Secretを再発行したのに古い値がCloudflareへ残っている。
- MetaのThreadsアプリIDとSecretが別アプリ由来。
- 長期トークン交換時のパラメーター不足・形式違い。今回の変更で対応。
- Meta側で新規トークンが有効と認識されない事象。

**Meta App Secret、Threads App Secret、アクセストークンをGitHubやチャットに貼らないこと。** 画像に出た秘密値は必ず再発行する。

## 公式資料

- https://www.postman.com/meta/threads/documentation/dht3nzz/threads-api
- https://github.com/fbsamples/threads_api
