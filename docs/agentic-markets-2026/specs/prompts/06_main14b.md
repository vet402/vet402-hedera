目的: vet402/vet402-hedera の本番網モード（seq 14、main a1aafe4）に、実際に送る経路を足す（seq 14b）。送る操作は Claude（依頼者）が後で1件ずつ打つ。あなたは送らない。進捗も最終報告も日本語。
まず読む: src/boot/network.ts、src/mainnet/budget.ts、src/mainnet/run.ts、test/mainnet/*、src/spend/allowance.ts、src/hcs/topic-live.ts、src/verdict/paid-live.ts、src/live/testnet.ts（鍵の読み込み関数と SDK の使い方）、docs/agentic-markets-2026/specs/SPEC.md の本番網の上限表。
作る物: src/mainnet/run.ts の --kind ごとに、--dry（表示だけ・既定）と --send（実際に送る）の2つ。--send は gate が mainnet を返し、budget の上限と allowlist を通ったときだけ送る。送ったら tx id と mirror の result を台帳 state/mainnet_ledger.json（git 管理外）に書く。種類:
- create_b: 口座 B を作る。新しい鍵を生成し ~/.vet402-hedera/mainnet_B.json に mode 600 で保存（中身は表示しない・既にあれば上書きせず止まる）。初期残高 0 HBAR。
- associate_usdc --account A|B: USDC（token 0.0.456858・mirror で symbol USDC を確認済み）を associate。
- hcs_topic: HCS topic を1つ作る（memo "vet402 x402 purchase receipts v1 mainnet"、submit key は A、admin key なし）。topic id を台帳に。
- hcs_message --text <1024 byte 以下>: 台帳の topic に1件。
- verdict_buy: A → B に 0.5 HBAR。台帳の回数が5に達したら止まる。
レート: --rate-url で受け取った Hedera mirror の /api/v1/network/exchangerate を毎回取り直し、cent_equivalent/hbar_equivalent から USD を計算する（手計算しない）。出典 URL と時刻を台帳に残す。手数料は送る前に SDK の見積もり、無ければ上限表の単価で見積もる。
鍵: 口座 A の鍵は ~/.vet402-hedera/mainnet_A.json を既存と同じ読み込み関数で読む。中身を表示・ログ・commit しない。
試験: 各 kind の --dry が execute を呼ばない、--send でも上限超過・allowlist 外・承認欠け・回数超過で execute を呼ばない、create_b が既存ファイルを上書きしない。SDK は差し替えて試験し、試験で本番網に接続しない。
止まる条件: 本番網・試験網とも実際の取引を送らない。push・デプロイしない。commit はこの作業ツリーに1つ（件名 "seq 14b: mainnet send paths behind the $0.90 stop"）。
実チェック: `HEDERA_NETWORK=testnet npm test` を回し tests/pass/fail を貼る。各 kind の --dry の出力（HEDERA_NETWORK=mainnet VET402_MAINNET_APPROVED=2026-12-03 VET402_MAINNET_CAP_USD=0.90）を貼る。
報告: 「こちらの手番／変えたもの／見つけたもの」と確かめられなかった点。各 kind を送るコマンドを1行ずつ書く。
