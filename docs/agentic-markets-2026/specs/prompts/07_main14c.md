目的: vet402/vet402-hedera の本番網モード（src/mainnet/）を直す（seq 14c）。進捗も最終報告も日本語。この作業ツリーは本番網で既に3件送った状態で、state/mainnet_ledger.json（git 管理外）がある。この台帳ファイルは消さない・書き換えない（読むのはよい）。
起きたこと（12/04 20:30 実測・mirror）:
- 0.0.10968738-1796383640-153625535 CRYPTOCREATEACCOUNT SUCCESS 手数料 1.04118221 HBAR
- 0.0.10968738-1796383657-809031760 TOKENASSOCIATE（A）SUCCESS 1.04118221 HBAR
- 0.0.10968738-1796383664-829460144 TOKENASSOCIATE（B・B の署名も付く）INSUFFICIENT_TX_FEE 0.00416472 HBAR
原因の見立て: max fee を見積もり（1.04118229 HBAR）ちょうどにしており、署名が2つの B の associate は実費が上回った。
直すこと:
1. 送った後、mirror から charged_tx_fee と result を取り、台帳の行に actualHbar・actualUsd・result を書く。予算の累計は actual があれば actual、無ければ見積もりで数える。
2. 回数の上限は result=SUCCESS の行だけ数える（失敗の行は費用だけ累計に入る）。既存の台帳の行（result が null）は mirror で取り直して数える（読むだけ、ファイルは次の送信時に新しい行を足すだけ）。
3. max fee は見積もりの 1.25 倍。種類ごとの1件の上限は usdc-associate を $0.07 に上げる（合計の $0.90 は変えない）。
4. 試験: 失敗の行が回数に入らない、actual で累計する、合計 $0.90 を超える送信は止まる、max fee が 1.25 倍。
止まる条件: 本番網・試験網とも送らない。push しない。commit はこの作業ツリーに1つ（件名 "seq 14c: count actual mainnet fees and only successful rows"）。
秘密: ~/.vet402-hedera/ のファイルを開いて表示・ログ・commit しない。
実チェック: `HEDERA_NETWORK=testnet npm test` を回し tests/pass/fail を貼る。associate_usdc --account B の --dry 出力（HEDERA_NETWORK=mainnet VET402_MAINNET_APPROVED=2026-12-03 VET402_MAINNET_CAP_USD=0.90、--rate-url https://mainnet-public.mirrornode.hedera.com/api/v1/network/exchangerate）を貼り、累計の USD と残りを表示させる。
報告: 「こちらの手番／変えたもの／見つけたもの」と確かめられなかった点。
