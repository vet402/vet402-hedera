目的: Uniswap の賞の証拠として、Unichain Sepolia（chainId 1301・試験網）で、Hedera の判定 ALLOW のあとに Trading API 経由の swap を1件成功させ、tx ID を得る。進捗も最終報告も日本語。
材料: 試験網のウォレット 0x6db137549302E9b98abcB2a275b642f485895E2d（鍵は ~/.vet402-keys/chiangmai-testnet.json の「配備役」。中身を表示・ログ・commit しない。読み込みは環境変数でパスを渡すスクリプトの中だけ）。残高（12/04 19:50 実測）: Ethereum Sepolia 0.03 ETH、Base Sepolia 0.0128 ETH、Unichain Sepolia 0。Trading API キーは環境変数 UNISWAP_API_KEY（呼ぶ側が ~/.vet402-hedera/uniswap_api_key から入れる。ファイルを開かない）。リポの src/uniswap/payWithAnyToken.ts は未署名の approval と swap の tx を組む。
やること:
1. Ethereum Sepolia → Unichain Sepolia に 0.01 ETH を公式の橋（Unichain の公式ドキュメントにある L1StandardBridge。アドレスは公式ドキュメントと Sepolia のエクスプローラの両方で照合し、照合できなければ止まる）で同じアドレスへ送る。着金を Unichain Sepolia の RPC で確かめる。
2. scripts/uniswap-swap-testnet.ts を作る: VetDeliveryPolicy で ALLOW を確かめた後（デモの売り手は ALLOW を返す固定の依存でよいが、そうだと明記する）、payWithAnyToken で native ETH → USDC（0x31d0220469e10c4E71834a79b1f276d740d3768F）を 0.001 ETH 分組み、署名して Unichain Sepolia に送る。chainId 1301 以外では送らない。
3. 成功した swap の tx hash と Unichain Sepolia のエクスプローラ URL を docs/agentic-markets-2026/night1-status.md と FEEDBACK.md に1行ずつ足す。
止まる条件: 試験網（Sepolia・Unichain Sepolia）以外には何も送らない。本番網の鍵・~/.vet402-hedera/mainnet_A.json に触れない。送る額は橋 0.01 ETH と swap 0.001 ETH と手数料だけ。push・デプロイしない。commit はこの作業ツリーに1つ（件名 "uniswap: testnet swap on Unichain Sepolia after ALLOW"）。同じ失敗3回で止まって原因を書く。
実チェック: `HEDERA_NETWORK=testnet npm test` を回し tests/pass/fail を貼る。橋と swap の tx は RPC の receipt の status=1 を貼る。
報告: 「こちらの手番／変えたもの／見つけたもの」と確かめられなかった点。
