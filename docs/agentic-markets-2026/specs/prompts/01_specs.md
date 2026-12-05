目的: 会期開始時に vet402-hedera リポの docs/agentic-markets-2026/specs/ へ入れる計画書を、あとで公開しても困らない形で作る。報告は日本語。計画書の本文は英語。
読む: output/1127/agenticmarkets/AUDIT_PACKAGE.md（§5〜§7、§10、§12、§13、§16〜§18）、output/1126/agenticmarkets/PRIZE_DELTA_1202_r2.md（§1 と §3。§5 は使わない）。
書く: output/1204/am_specs/ の4ファイルだけ。SPEC.md（作る物 7-1〜7-9 と受け入れの試験）、CONTINUITY.md（会期前の物と会期中に作る物の表。会期前の購入 tx 0.0.10571514-1795746070-806477451、commit 688543a2・3962d3ef）、WORK_TABLE.md（ファイルごとの作業表。7-1・7-2・7-3・7-4 を先、試験網だけ、小さい commit に分ける）、GROK_BUILD_BRIEF.md（会期の最初の夜に Grok へ渡す実装の指示。コードは含めない）。
GROK_BUILD_BRIEF.md の必須: 試験網だけ（HEDERA_NETWORK=testnet 以外は起動時に失敗する作りにする）。~/.vet402-hedera/mainnet_A.json を開かない・使わない・指さない。試験網の鍵 ~/.vet402-hedera/testnet_A.json と testnet_B.json は実行時にコードが読むだけで、表示・ログ・commit しない。先に単体試験と spy の試験を書く。小さい commit（1機能ずつ）。push 先は新しい非公開リポの main だけ。リポの公開・PR・投稿・送信・本番網の tx・入金をしない。試験網の口座が無い・残高が無いときは tx を送らず「待ち」と書いて次へ進む。終わりの条件とコマンド。
入れない物: オーナーの発言・承認の記録・個人名・メール・ローカルの絶対パス（鍵の場所の2つは GROK_BUILD_BRIEF.md だけ可）・競合の悪口・未確認の主張。GROK_BUILD_BRIEF.md はリポに commit しない、と冒頭に書く。
規則: we / our を使わない。セミコロンと ", not X" を使わない。作り話をしない。会期前なのでコードは書かない（擬似コードも書かない）。
完了条件: 4ファイルがあり、grep で個人名・メールアドレス・ローカルのパスが SPEC・CONTINUITY・WORK_TABLE に 0 件。
止まる条件: 送金・送信・公開・外部への書き込みはしない。報告: こちらの手番／変えたもの／見つけたもの。
