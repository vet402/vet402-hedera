# E2E testnet

Hedera testnet で、UNPROVEN の売り手に対する verify-now から、HCS の purchase と verdict、ALLOW、VetDeliveryPolicy、エージェントの支払い、その後の HCS 照合までを1回通した記録です。topic は既存の `0.0.11716583` で、新しい topic は作っていません。sequence 1〜6 は試験の fixture（`latency_ms` 42）のままです。

売り手は `scripts/e2e-testnet.ts` がローカルで起こした自前の x402 売り手です。第三者のホストではありません。HTTP 402 を返し、口座 B に 0.001 HBAR（100000 tinybar）が届いてから本文を返します。

- vet402: 口座 A `0.0.11697046`
- 売り手の受取: 口座 B `0.0.11697054`
- エージェント: 口座 C `0.0.11728467`
- 売り手 URL: `http://127.0.0.1:56212/resource`
- 本文: `local x402 seller started by scripts/e2e-testnet.ts. This seller is our own stand-in, not an independent third party.`

| 段 | tx id | HashScan URL | HCS sequence | mirror の result |
|---|---|---|---|---|
| 口座 C を作る | 0.0.11697046@1796387586.018898835 | https://hashscan.io/testnet/transaction/0.0.11697046-1796387586-018898835 | — | SUCCESS |
| 売り手は UNPROVEN | — | — | — | 取引なし |
| verify-now の試し払い | 0.0.11697046@1796387589.445943953 | https://hashscan.io/testnet/transaction/0.0.11697046-1796387589-445943953 | — | SUCCESS |
| HCS purchase（vet402） | 0.0.11697046@1796387591.998717954 | https://hashscan.io/testnet/transaction/0.0.11697046-1796387591-998717954 | 7 | SUCCESS |
| HCS verdict | 0.0.11697046@1796387599.514956281 | https://hashscan.io/testnet/transaction/0.0.11697046-1796387599-514956281 | 8 | SUCCESS |
| VetDeliveryPolicy が ALLOW を通す | — | — | — | 取引なし |
| エージェントの支払い | 0.0.11728467@1796387603.836558968 | https://hashscan.io/testnet/transaction/0.0.11728467-1796387603-836558968 | — | SUCCESS |
| HCS purchase（agent） | 0.0.11697046@1796387610.017448806 | https://hashscan.io/testnet/transaction/0.0.11697046-1796387610-017448806 | 9 | SUCCESS |
| mirror 照合 | — | — | 1,2,3,4,5,6,7,8,9 | SUCCESS |

## 本物のメッセージ

fixture の6件と区別する印は `"fixture": false`、測った `latency_ms`、応答本文の sha256 です。

| sequence | fixture | latency_ms | response_sha256 | paid_by | kind |
|---|---|---|---|---|---|
| 7 | false | 203 | a93cef25695aa7c7eaa05ac21b6a655df0fdf0fe1a4af8669f4967b831b6bf1d | vet402 | purchase |
| 8 | false | — | — | — | verdict UNPROVEN→ALLOW |
| 9 | false | 4498 | a93cef25695aa7c7eaa05ac21b6a655df0fdf0fe1a4af8669f4967b831b6bf1d | agent | purchase |

## 照合

runMirrorVerify の行と、この実行が送ったメッセージを含む期待列は 一致。auditRowsMatch は true。
