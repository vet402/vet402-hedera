目的: vet402/vet402-hedera の /hedera ページと verdict の HTTP 経路を、Vercel（既存の無料枠）で公開できる形にする。審査の必須条件「Live deployment」の土台で最優先。進捗も最終報告も日本語。
まず読む: src/server/serve.ts、src/judge/check.ts、src/demo/run.ts、public/、package.json、docs/agentic-markets-2026/specs/SPEC.md の /hedera の節。
作る物: Vercel の Node 関数として同じ経路を出す薄い入口（api/ 配下、serve.ts の dispatch を再利用し、ロジックを二重にしない）と vercel.json の rewrites（/hedera と verdict の経路）。鍵なしで動く範囲（ページ・未払い 402・mirror の読み取り・回数制限）を本番の既定にする。鍵が要る支払い経路は環境変数が無いとき 503 と "waiting" を返す。README に「Live demo」節（URL は <public host>/hedera のまま）。
完了条件: `HEDERA_NETWORK=testnet npm test` が fail 0（tests は 72 以上）。`npx vercel build` が使えれば通す、使えなければ api の入口を node から直接呼ぶ試験を足して 200/402 を確かめる。
止まる条件: デプロイ・push・vercel login/link・環境変数の登録・本番網の取引・送金はしない。commit はこの作業ツリーの今のブランチに1つ（件名 "live: vercel entry for /hedera"）。network gate を弱めない。
秘密: ~/.vet402-hedera/ を開かない・表示しない・commit しない。
実チェック: 完了と言う前に試験を実際に回し tests/pass/fail の行を貼る。
報告: 「こちらの手番／変えたもの／見つけたもの」と確かめられなかった点。
