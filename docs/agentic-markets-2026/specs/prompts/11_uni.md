目的: vet402/vet402-hedera に Uniswap の連携（payWithAnyToken）を足す。Hedera の判定が ALLOW のときだけ、Uniswap Trading API で手持ちのトークンを支払いの資産に替えてから払う。賞 "Build with Uniswap (Continuity)" の芯。進捗も報告も日本語。
まず読む: docs/agentic-markets-2026/specs/SPEC.md（Uniswap・§9 の節があれば）、src/policy/VetDeliveryPolicy.ts、src/spend/*.ts、src/verdict/*.ts、test/ の書き方。Trading API: base https://trade-api.gateway.uniswap.org/v1、header x-api-key、/check_approval と /quote と /swap。12/04 19:20 の実測: Unichain Sepolia（chainId 1301、USDC 0x31d0220469e10c4E71834a79b1f276d740d3768F）で /quote は 200、Base Sepolia は UpstreamTimeoutError。
作る物: src/uniswap/payWithAnyToken.ts（VetDeliveryPolicy の ALLOW を確かめてから /check_approval → /quote → /swap の tx を組む。ALLOW でなければ API を呼ばずに止まる）、test/uniswap/payWithAnyToken.test.ts（fetch を差し替えて、ALLOW でない時に呼ばない・429/5xx の扱い・chainId の固定を試験）、FEEDBACK.md（Trading API を使った感想: 呼んだ API・チェーン・結果・詰まった点。12/04 の Base Sepolia の UpstreamTimeoutError と Unichain Sepolia の 200 を事実として書く。we を使わない）、README の "Uniswap" 見出し（payWithAnyToken と ALLOW の確認のファイルパスと行番号）。
鍵: API キーは環境変数 UNISWAP_API_KEY から読む。~/.vet402-hedera/ のファイルは開かない・表示しない。試験はキーなしで通る形。
止まる条件: 実際の swap の送信・送金・本番網の取引・push・デプロイはしない（tx は組むところまで。送るのは後で人が決める）。commit はこの作業ツリーに1つ（件名 "uniswap: payWithAnyToken after ALLOW"）。network gate を弱めない。
実チェック: `HEDERA_NETWORK=testnet npm test` を回し tests/pass/fail を貼る。
報告: 「こちらの手番／変えたもの／見つけたもの」と確かめられなかった点。
