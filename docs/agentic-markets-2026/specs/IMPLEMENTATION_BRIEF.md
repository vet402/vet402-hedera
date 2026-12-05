Published on 2026-12-05 as part of the AI-use disclosure. This brief was written while the repository was private, and its first line and the private-repository wording below are the original text.

This file stays out of the repository. Do not commit it.

# First-night build brief

Implement the first-build rows in `WORK_TABLE.md` seq 1 through seq 9. The contracts are in `SPEC.md` items 7-1, 7-2, 7-3, and 7-4, plus the boot rule in "First-build safety". Write no code for seq 10 or later on this night.

The repository is a new private GitHub repository named `vet402/vet402-hedera`. It exists before this brief runs. If it is missing or its visibility is not PRIVATE, stop and report. The only push ref is `main` of that repository. Leave the visibility private.

## Network

The process starts only when `HEDERA_NETWORK` equals `testnet`. Any other value, including an empty value, stops the process before a client is created and before a key file is opened. Write that test before the boot code.

Send no mainnet transaction. Open no mainnet key file. Read no mainnet key file. Put no mainnet key path in source, tests, logs, or commits.

## Keys

The only key files the process may read are `~/.vet402-hedera/testnet_A.json` and `~/.vet402-hedera/testnet_B.json`. The process reads them at runtime for a live testnet step. The process does not print them, log them, or commit them.

Unit tests and spy tests use fixtures. They do not read those files.

If either file is missing, if the account is absent on the testnet mirror, if the balance cannot be read, or if the balance is zero, send no transaction for that step. Append one line to `docs/agentic-markets-2026/night1-status.md` with the seq number and the word `waiting`. Continue to the next seq that can proceed. On 2026-12-02 at 14:50 JST the testnet mirror showed accounts `0.0.11697046` and `0.0.11697054` for the two planned addresses, with 10 HBAR each from the public faucet. Both were created by the faucet with no key recorded on the mirror (hollow). The first transaction that each account signs and pays for may complete the account, so check that step first on account A. Spend at most 5 HBAR per account in total on this night. Treat a 404 as a missing account.

## Order

For each seq from 1 to 9:

1. Write the tests named in `WORK_TABLE.md`.
2. Run them and see them fail for the missing behavior.
3. Write the implementation for that seq only.
4. Run the tests with `HEDERA_NETWORK=testnet`.
5. Create one commit for that seq when those tests pass, or when the live step has recorded `waiting` and the fixture tests pass.
6. Push `main` to the private repository.

Seq 1, seq 2, seq 3, seq 5, and seq 6 have no live transaction. Finish them even when the testnet account is absent. Seq 4, seq 7, seq 8, and seq 9 record `waiting` and continue when a transaction cannot be sent.

## Keep out of this night

- A pull request.
- A change to repository visibility.
- A post, a message, a form submission, or any other send.
- A mainnet transaction.
- A deposit, a faucet claim, or any other funding step.
- Items 7-5 through 7-9, the page, the Uniswap box, and escrow.
- This brief.

## End

The night is complete when all of the following are true.

- Seq 1 through seq 9 each have one commit on `main`.
- `HEDERA_NETWORK=testnet npm test` exits 0.
- `HEDERA_NETWORK=mainnet npm test` exits non-zero.
- `npm test` with `HEDERA_NETWORK` unset exits non-zero.
- Live steps are either passing or recorded as `waiting` in `docs/agentic-markets-2026/night1-status.md`.
- `git status --short` lists no key file and does not list this brief.
- `git log` contains no key material.
- The remote is only the private repository, and the branch updated by the push is `main`.
- No mainnet transaction id was created.

## Commands

Run these at the end. Run the tests from the repository root.

```
git remote -v
git status --short
git log --oneline
HEDERA_NETWORK=testnet npm test
HEDERA_NETWORK=mainnet npm test
env -u HEDERA_NETWORK npm test
git push origin main
```

`git remote -v` shows only the private repository. `git status --short` shows a clean tree after the last commit, with this brief left outside the work tree. `HEDERA_NETWORK=testnet npm test` exits 0. The next two test commands exit non-zero. `git push origin main` updates `main` and no other ref.
