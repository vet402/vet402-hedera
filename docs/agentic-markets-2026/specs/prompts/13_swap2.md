目的: vet402/vet402-hedera の scripts/uniswap-swap-testnet.ts を、固定の ALLOW ではなく Hedera testnet の HCS に記録された本物の判定で動かし、Unichain Sepolia で swap をもう1件成功させる。審査員に「ALLOW のあとで Uniswap を呼ぶ」が本物だと見せるため。進捗も最終報告も日本語。
材料: HCS topic 0.0.11716583 の sequence 8 が {"kind":"verdict","from":"UNPROVEN","to":"ALLOW","fixture":false}（売り手は口座 B 0.0.11697054 の stand-in、docs/agentic-markets-2026/E2E_TESTNET.md）。testnet mirror https://testnet.mirrornode.hedera.com/api/v1/topics/0.0.11716583/messages。ウォレット 0x6db137549302E9b98abcB2a275b642f485895E2d（鍵は ~/.vet402-keys/chiangmai-testnet.json の配備役、表示・ログ・commit しない）。Unichain Sepolia の ETH 残高は約 0.009。UNISWAP_API_KEY は環境変数で渡してある。
やること: readVerdict を mirror の HCS から読む実装にし（fixture: false の最新の verdict 行で売り手を判定、ALLOW 以外なら Trading API を呼ばずに止まる）、その判定の sequence を出力に出す。0.001 ETH → USDC の swap を1件送り、tx hash・receipt status・使った HCS sequence を E2E_TESTNET.md と FEEDBACK.md に1行ずつ足す（英語、we を使わない）。古い「固定の ALLOW」の記述は、旧 swap 0x12cc… のときの事実として残す。
止まる条件: 試験網以外に送らない。push しない。commit 1つ（件名 "uniswap: swap after the live HCS verdict"）。同じ失敗3回で止まる。
実チェック: HEDERA_NETWORK=testnet npm test の tests/pass/fail と、RPC の receipt status。
報告: 「こちらの手番／変えたもの／見つけたもの」と確かめられなかった点。
