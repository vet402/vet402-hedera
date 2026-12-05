目的: ETHGlobal Agentic Markets（Continuity Track）の提出用に、README.md・提出文・動画台本を全面的に書き直す。応募は Hedera「Built on Hedera」と Uniswap「Build with Uniswap」Continuity 枠（$2,000）の2つだけ。
まず次を Read: ~/.claude/skills/hackathon-submission/SKILL.md（冒頭3行の型・資格要件への1対1回答・we 禁止・読まれる日に真）。賞の文: <workdir>/agenticmarkets_audit_20261205/02_prize_text/page_text_2026-12-02.txt の 92-108 行（Built on Hedera）と 253-268 行（Uniswap Continuity）。旧提出文（事実の材料として使う、形は捨てる）: <ops-repo>/output/1204/submission_draft/DESCRIPTION_DRAFT.md。

作業ツリー: <workdir>/w7（vet402/vet402-hedera、main = 4607d8e）。書くもの:
(1) README.md（リポ）を次の順で書き直す。既存の「Before this event」「Built during this event」の節の中身（タグ・commit 一覧）と行番号の指し示しは残し、末尾近くに移す:
  What it does（3文）→ Architecture（mermaid。agent → VetDeliveryPolicy → verdict（HCS topic）→ vet402 trial buy → seller、ALLOW の後に Agent Kit transfer / Uniswap EXACT_OUTPUT → USDC transfer）→ Quick start（judge が鍵なしで回せる: git clone, npm ci, HEDERA_NETWORK=testnet npm test, npm run -s judge-check:hedera, PORT=8787 HEDERA_NETWORK=testnet npm run serve と curl。鍵ありの再現: scripts/e2e-testnet.ts, scripts/agentkit-testnet.ts, scripts/hip336-testnet.ts, scripts/uniswap-swap-testnet.ts の実行コマンドと要る環境変数の名前だけ）→ Evidence（取引の表: 何の取引か・ID・HashScan/Uniscan リンク）→ What is mocked / limits（代役の売り手 B は vet402 自身が scripts/e2e-testnet.ts で立てた物／topic 0.0.11716583 の seq 1-6 は test fixture、7-9 が実走／公開ホストの verdict は払えない（402 の accepts は出すが受け付けない）／ALLOW は1回の配達で出る暫定判定（24時間）／mainnet の5件は "mainnet path smoke test between two vet402 accounts"）→ AI usage（Cursor の Grok エージェントと Claude Code が書いたもの・Claude が書いた spec は docs/agentic-markets-2026/specs）→ Roadmap（3行）→ Before this event → Built during this event（今日の commit も足す: e265157 a613c2a 7a1a315 aa9f60e 382c3ca 888fff3 fcc82a8 738ada2 859cf1c 9d04f16）→ Uniswap（コードの行を指す。行番号は最新のファイルを grep -n / sed -n で確かめて書く）。
(2) docs/agentic-markets-2026/VIDEO_SCRIPT.md（リポ）: 2〜4分の英語の台本と字幕案。今の動画は 11 カット 200 秒（<ops-repo>/output/1204/promo/video/src/cuts.ts が正）。この構成と言い回しを土台に、変更は最小にする: (a) Uniswap のカット（今のカット8、14秒）を 12 秒以内にし、余った秒を隣のカットへ回して合計 200 秒を保つ。中身は「ALLOW の後でだけ Uniswap で売り手の値段ちょうどの USDC を作って払う」。(b) "Sequences 1 to 6 on the topic are test fixtures." に当たる一文を、HCS を見せるカット（5 か 9）に入れる。(c) 各カットの語数を書き、1分140語で読んでカットの秒数に収まること。名乗りは "I'm Sen."。会社名を出すなら 株式会社vet402（英語では vet402 Inc. とは書かない、vet402 とだけ）。
(3) 提出文: <workdir>/w7_DESCRIPTION_DRAFT.md に書く（リポには置かない）。欄は「## Short description」「## Description」「## How it's made」「## Built on Hedera」「## Build with Uniswap」「## Notes (not for the form)」。
  - Short description: 100字以内のタグライン。案 "vet402 test-buys an x402 seller first. A Hedera agent pays only after that delivery proof is on HCS."
  - 各欄の1行目に「課題と作った物」。取引 ID と行番号は各欄の末尾の "Evidence" に8本以内。本文に ID を散らさない。
  - Built on Hedera: 4条件に1条件1段落で答える。「以前から存在した」は、2026-11-27 02:21:17Z の Hedera mainnet の x402 決済 0.0.10571514-1795746070-806477451（CRYPTOTRANSFER SUCCESS。Blocky402 の feePayer 0.0.10571514 が手数料 369603 tinybar を払い、0.0.10968738 から 0.0.10963430 へ 5554939 tinybar）と、vet402/vet402 の commit 688543a2bd7092ed0e97ef71b5846781b96b08a6（2026-11-27, feat: Hedera lane for L1）と 3962d3ef7ef6e48b26a8d25858697627a30cf60e（2026-11-27, Hedera lane first）で示す。タグ pre-agenticmarkets-2026 も書く。Extra points: 新しい Hedera サービス5つ（HCS、Hedera Agent Kit の policy、HIP-336 allowance、Scheduled Transaction、ERC-8004 on Hedera testnet）、vet402.com の本番の実績（<workdir>/agenticmarkets_audit_20261205/06_evidence/observatory_state_2026-12-04T2121Z.json の数字、日付つき過去形）、roadmap。
  - Build with Uniswap: 「ALLOW の後でだけ Uniswap の流動性を使い、売り手の値段ちょうどの USDC を作って払う」。取引リンク・FEEDBACK.md・コードの行。資格要件（公開リポ・FEEDBACK.md・フォーム送信済み 2026-12-05・README がコードの行を指す）に1対1。
  - mainnet の5件は "mainnet path smoke test between two vet402 accounts" と1行だけ（主要欄の Evidence には入れない）。
  - TBD は動画の URL と長さだけ（<TBD: video URL> の形）。
  - 1欄 4,000 字以内（python3 で len を測り、Notes に欄ごとの字数を書く）。we・セミコロン・em ダッシュ 0件（grep で測って Notes に書く）。
主な事実（全部 mirror / RPC で確かめ済み。使うときに数字を変えない）:
- testnet 口座 A=0.0.11697046（vet402）、B=0.0.11697054（代役の売り手）、C=0.0.11728467（エージェント）、D=0.0.11741254（記録の無い新しい口座、2026-12-05 作成 0.0.11697046-1796453306-819677508）。
- HCS topic 0.0.11716583: seq 1-6 は 2026-12-03 の test fixture。seq 7 purchase paid_by vet402（試し買い 0.0.11697046-1796387589-445943953）、seq 8 verdict UNPROVEN→ALLOW、seq 9 purchase paid_by agent（0.0.11728467-1796387603-836558968）。2026-12-04。
- Agent Kit（2026-12-05）: D への transfer_hbar_tool は policy が止め、取引は作られなかった（C の取引一覧が前後で同じ）。B への 0.001 HBAR は 0.0.11728467-1796453478-965926922 SUCCESS。記録 docs/agentic-markets-2026/AGENTKIT_TESTNET.md。
- HIP-336: approve 0.0.11697046-1796420382-650747061、上限内 0.0.11728467-1796420385-084124164 SUCCESS、超過 0.0.11728467-1796420383-023825404 AMOUNT_EXCEEDS_ALLOWANCE。Scheduled 0.0.11735241（作成 0.0.11697046-1796420390-623479259）。記録 docs/agentic-markets-2026/HIP336_TESTNET.md。
- ERC-8004: 登録 0.0.11697046-1796380565-953574041（agent 536）、feedback 2件目 0.0.11697054-1796452723-946239306（2026-12-05, score 100, feedbackUri = raw の docs/agentic-markets-2026/erc8004/feedback-delivery.json）。
- Uniswap（Unichain Sepolia 1301、2026-12-05）: EXACT_OUTPUT スワップ 0x2673f17a73cf45c08fa43a6c8d412026c902478a9319b03e5a095c9fdca2985c（10000 USDC 単位を作る）、売り手 B の EVM アドレス 0x6a9ffaa29dbad4176d5b75bb568cb3a4b2284573 へ USDC 10000 単位の transfer 0x7d01051f8b8a958384502c41c45529386ff8f0773c9d33a436249267a44fd829。どちらも receipt 0x1。前の2本 0x12cc499144dd4229106eb8318c05d9b23a6a190a872bca1bda2c8e9c90b78b7b（固定 ALLOW）と 0x1d0e8f6decd6bc8163cfce6e93a14c789b851d869b682c458d5b167f8602566a（seq 8 を読んだ EXACT_INPUT）。
- 公開デモ https://vet402-hedera.vercel.app/hedera は mirror から seq 1-9 を表で出し、1-6 に test fixture の印。GET /api/hedera/verdict は 402 と x402 の accepts（payTo 0.0.11697046、maxAmountRequired 100000）を返し、note "payment acceptance is not live on this public host"。
- 試験: Node 24 で HEDERA_NETWORK=testnet npm test → 147 pass 0 fail（2026-12-05）。
- コードの行は自分で最新ファイルから測る。旧提出文の行番号は古いので使わない。
完了条件: README と VIDEO_SCRIPT を commit（push しない）、提出文を <workdir>/w7_DESCRIPTION_DRAFT.md に保存、npm test fail 0（README の行を試験が見ている場合がある）、報告に欄ごとの字数・禁止語の件数・README/提出文が引用する「ファイル:行」と取引 ID の一覧を付ける。
共通の決まり:
- 進捗も最終報告も日本語で書く。
- 止まる条件: Hedera mainnet・その他の本番網には一切触らない（新しい mainnet の取引を作らない）。push・デプロイ・ブランチ切り替え・履歴の書き換え・外部への投稿やフォーム送信はしない。network gate（testnet 以外で止まる）を弱めない。入力が要るときは止まって書く。それ以外は続ける。
- 秘密: 鍵ファイル（~/.vet402-hedera/*.json, ~/.vet402-keys/*）と環境変数の鍵の値を、表示・ログ・commit・ドキュメントに出さない。cat しない。スクリプトの中で読むだけ。
- 公開の英語文（docs・FEEDBACK・コードのコメント）: 主語は I か vet402/it。we・セミコロン・em ダッシュを使わない。数字は日付つきの過去形。
- 実チェック: 完了と言う前に Node 24 で `PATH=/opt/homebrew/opt/node@24/bin:$PATH HEDERA_NETWORK=testnet npm test` を回し、ℹ tests/pass/fail の行を報告に貼る。fail が1件でもあれば完了と言わない。
- commit はこの作業ツリーの main に、小さく作業ごとに（git add -A 禁止、git add <path> の前に git diff）。commit 文の最後に「verified: <種類>」。push はしない（取り込みは依頼側がする）。
- 報告の形: 「こちらの手番／変えたもの（commit SHA）／見つけたもの」。最後に確かめられなかった点と探した場所。
- 締切: 2026-12-06 01:00 JST までに commit を済ませる。
