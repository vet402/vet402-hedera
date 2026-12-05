目的: vet402/vet402-hedera で、ERC-8004 の feedback の実際の取引を Hedera testnet で1件成功させる（審査で見せる取引 ID を得る）。進捗も報告も日本語。
まず読む: src/erc8004/feedback.ts と test/erc8004/feedback.test.ts（seq 11）、src/live/testnet.ts、src/boot/network.ts、docs/agentic-markets-2026/night1-status.md。公開の契約（testnet）: Identity 0x4c74ebd72921d537159ed2053f46c12a7d8e5923、Reputation 0xc565edcba77e3abeade40bfd6cf6bf583b3293e0。
分かっていること: 試験網の口座 0.0.11697046 と 0.0.11697054 はどちらも Identity に登録が無く、giveFeedback が通らない。ERC-8004 は自分のエージェントへの feedback を禁じる作りの可能性がある。
やること: 片方の試験網の口座を Identity にエージェントとして登録し、もう片方からその agentId に feedback を送る。必要な署名・ABI は既存コードと公開情報から組む。登録と feedback の tx ID と HashScan の URL を night1-status.md に1行ずつ足す。コードは src/erc8004/ に register の関数と試験を足す。
止まる条件: 本番網には一切触れない（network gate を弱めない）。送金は試験網の手数料だけ。push・デプロイはしない。commit はこの作業ツリーに1つ（件名 "seq 11b: 7-7 register and feedback on testnet"）。3回試して通らなければ止まって原因を書く。
秘密: 鍵ファイルは既存コードの読み込み関数経由でだけ使い、中身を表示・ログ・commit しない。
実チェック: `HEDERA_NETWORK=testnet npm test` を回し tests/pass/fail を貼る。tx は mirror で SUCCESS を確かめて結果行を貼る。
報告: 「こちらの手番／変えたもの／見つけたもの」と確かめられなかった点。
