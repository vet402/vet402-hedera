import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { PrivateKey } from "@hiero-ledger/sdk";
import { main } from "../../src/mainnet/run.ts";
import { buildMainnetTx, type SdkCall } from "../../src/mainnet/tx.ts";
import { loadKeyFile } from "../../src/live/testnet.ts";

const APPROVED = {
  HEDERA_NETWORK: "mainnet",
  VET402_MAINNET_APPROVED: "2026-12-03",
  VET402_MAINNET_CAP_USD: "0.90",
};

const AT = "2026-12-03T00:00:00.000Z";
const RATE_URL = "https://mirror.example/api/v1/network/exchangerate";
const PAYER = "0.0.10968738";

function rateBody(): string {
  const seconds = Date.parse(AT) / 1000;
  return JSON.stringify({
    current_rate: {
      cent_equivalent: 500000,
      hbar_equivalent: 100000,
      expiration_time: 1798761600,
    },
    timestamp: `${seconds}.000000000`,
  });
}

function workspace(): { dir: string; ledgerPath: string; keyFile: (which: "A" | "B") => string } {
  const dir = mkdtempSync(join(tmpdir(), "vet402-send-"));
  return {
    dir,
    ledgerPath: join(dir, "mainnet_ledger.json"),
    keyFile(which) {
      return join(dir, `mainnet_${which}.json`);
    },
  };
}

type FetchText = (url: string) => Promise<{ ok: boolean; status: number; body: string }>;

function fetchText(symbol = "USDC"): FetchText {
  return async (url) => {
    if (url === RATE_URL) return { ok: true, status: 200, body: rateBody() };
    if (url === "https://mirror.example/api/v1/tokens/0.0.456858") {
      return { ok: true, status: 200, body: JSON.stringify({ symbol }) };
    }
    if (url.startsWith("https://mirror.example/api/v1/transactions/")) {
      return { ok: true, status: 200, body: JSON.stringify({ transactions: [{ result: "SUCCESS" }] }) };
    }
    throw new Error(`unexpected fetch ${url}`);
  };
}

function recordingSdk() {
  const calls: string[] = [];
  const ops: SdkCall[] = [];
  return {
    calls,
    ops,
    sdk: {
      async estimateUsd() {
        calls.push("estimate");
        return null;
      },
      async execute(op: SdkCall) {
        calls.push("execute");
        ops.push(op);
        return {
          transactionId: "0.0.10968738@1700000000.1",
          accountId: "0.0.555",
          topicId: "0.0.777",
        };
      },
    },
  };
}

function io(
  place: ReturnType<typeof workspace>,
  seen: ReturnType<typeof recordingSdk>,
  env: Record<string, string | undefined> = APPROVED,
  read: FetchText = fetchText(),
) {
  let out = "";
  let err = "";
  return {
    text: () => ({ out, err }),
    io: {
      env,
      ledgerPath: place.ledgerPath,
      stdout(chunk: string) {
        out += chunk;
      },
      stderr(chunk: string) {
        err += chunk;
      },
      execute() {
        seen.calls.push("legacy-execute");
      },
      fetchText: read,
      sdk: seen.sdk,
      keyFile: place.keyFile,
      now: () => "1999-01-01T00:00:00.000Z",
    },
  };
}

const DRY: Record<string, { args: string[]; out: string }> = {
  create_b: {
    args: ["--dry", "--kind", "create_b", "--rate-url", RATE_URL],
    out: [
      "network: mainnet",
      "kind: create_b",
      "payee: new account B",
      "amount: 1.00000000 HBAR (0.05000000 USD)",
      "spent: 0.00000000 USD",
      "remaining: 0.90000000 USD",
      "rate: 0.05000000 USD/HBAR",
      `source: ${RATE_URL}`,
      `at: ${AT}`,
      "initial: 0 HBAR",
    ].join("\n") + "\n",
  },
  associate_usdc: {
    args: ["--dry", "--kind", "associate_usdc", "--account", "A", "--rate-url", RATE_URL],
    out: [
      "network: mainnet",
      "kind: associate_usdc",
      `payee: ${PAYER}`,
      "amount: 1.40000000 HBAR (0.07000000 USD)",
      "spent: 0.00000000 USD",
      "remaining: 0.90000000 USD",
      "rate: 0.05000000 USD/HBAR",
      `source: ${RATE_URL}`,
      `at: ${AT}`,
      "token: 0.0.456858",
      "symbol: USDC",
      "account: A",
    ].join("\n") + "\n",
  },
  hcs_topic: {
    args: ["--dry", "--kind", "hcs_topic", "--rate-url", RATE_URL],
    out: [
      "network: mainnet",
      "kind: hcs_topic",
      "payee: new topic",
      "amount: 0.40000000 HBAR (0.02000000 USD)",
      "spent: 0.00000000 USD",
      "remaining: 0.90000000 USD",
      "rate: 0.05000000 USD/HBAR",
      `source: ${RATE_URL}`,
      `at: ${AT}`,
      "memo: vet402 x402 purchase receipts v1 mainnet",
      "submit key: account A",
      "admin key: none",
    ].join("\n") + "\n",
  },
  hcs_message: {
    args: ["--dry", "--kind", "hcs_message", "--text", "dry-run", "--rate-url", RATE_URL],
    out: [
      "network: mainnet",
      "kind: hcs_message",
      "payee: ledger topic",
      "amount: 0.04000000 HBAR (0.00200000 USD)",
      "spent: 0.00000000 USD",
      "remaining: 0.90000000 USD",
      "rate: 0.05000000 USD/HBAR",
      `source: ${RATE_URL}`,
      `at: ${AT}`,
      "bytes: 7",
    ].join("\n") + "\n",
  },
  verdict_buy: {
    args: ["--dry", "--kind", "verdict_buy", "--rate-url", RATE_URL],
    out: [
      "network: mainnet",
      "kind: verdict_buy",
      "payee: account B",
      "amount: 0.50000000 HBAR (0.02500000 USD)",
      "spent: 0.00000000 USD",
      "remaining: 0.90000000 USD",
      "rate: 0.05000000 USD/HBAR",
      `source: ${RATE_URL}`,
      `at: ${AT}`,
    ].join("\n") + "\n",
  },
};

for (const [kind, spec] of Object.entries(DRY)) {
  test(`${kind} --dry does not call execute`, async () => {
    const place = workspace();
    const seen = recordingSdk();
    const harness = io(place, seen);
    const code = await main(spec.args, harness.io);
    assert.equal(code, 0);
    assert.deepEqual(seen.calls, []);
    assert.equal(harness.text().out, spec.out);
  });
}

test("--send does not call execute when the cap, the allowlist, the approval, or the count fails", async () => {
  const cases: Array<{ name: string; args: string[]; env?: typeof APPROVED; ledger?: Array<Record<string, unknown>>; symbol?: string }> = [
    {
      name: "cap",
      args: ["--send", "--kind", "create_b", "--rate-url", RATE_URL],
      ledger: [
        {
          kind: "hcs-topic",
          payer: PAYER,
          payee: "0.0.topic",
          hbar: "0.86000000",
          usd: "0.86000000",
          rate: { usdPerHbar: "0.05000000", source: "seed", at: AT },
        },
      ],
    },
    {
      name: "allowlist",
      args: ["--send", "--kind", "associate_usdc", "--account", "C", "--rate-url", RATE_URL],
    },
    {
      name: "approval",
      args: ["--send", "--kind", "create_b", "--rate-url", RATE_URL],
      env: { HEDERA_NETWORK: "mainnet" },
    },
    {
      name: "count",
      args: ["--send", "--kind", "verdict_buy", "--rate-url", RATE_URL],
      ledger: [
        {
          kind: "account-b-create",
          payer: PAYER,
          payee: "0.0.200",
          hbar: "1.00000000",
          usd: "0.05000000",
          result: "SUCCESS",
          rate: { usdPerHbar: "0.05000000", source: "seed", at: AT },
        },
        ...Array.from({ length: 5 }, () => ({
          kind: "verdict-purchase",
          payer: PAYER,
          payee: "0.0.200",
          hbar: "0.50000000",
          usd: "0.02500000",
          result: "SUCCESS",
          rate: { usdPerHbar: "0.05000000", source: "seed", at: AT },
        })),
      ],
    },
  ];

  for (const item of cases) {
    const place = workspace();
    if (item.ledger) writeFileSync(place.ledgerPath, JSON.stringify({ rows: item.ledger }));
    const seen = recordingSdk();
    const harness = io(place, seen, item.env ?? APPROVED, fetchText(item.symbol));
    const before = item.ledger ? readFileSync(place.ledgerPath, "utf8") : "";
    const code = await main(item.args, harness.io);
    assert.equal(code, 1, item.name);
    const expectedErr = item.name === "approval" ? "refusing to send\n" : `refusing to send: ${item.name}\n`;
    assert.equal(harness.text().err, expectedErr, item.name);
    assert.deepEqual(seen.calls, [], item.name);
    if (item.ledger) assert.equal(readFileSync(place.ledgerPath, "utf8"), before, item.name);
  }
});

test("create_b --send does not overwrite an existing key file and does not call execute", async () => {
  const place = workspace();
  writeFileSync(place.keyFile("B"), "sentinel\n", { mode: 0o600 });
  const seen = recordingSdk();
  const harness = io(place, seen);
  const code = await main(["--send", "--kind", "create_b", "--rate-url", RATE_URL], harness.io);
  assert.equal(code, 1);
  assert.equal(readFileSync(place.keyFile("B"), "utf8"), "sentinel\n");
  assert.equal(statSync(place.keyFile("B")).mode & 0o777, 0o600);
  assert.deepEqual(seen.calls, []);
});

test("create_b --dry does not write a key file", async () => {
  const place = workspace();
  const seen = recordingSdk();
  const harness = io(place, seen);
  const code = await main(DRY.create_b.args, harness.io);
  assert.equal(code, 0);
  assert.equal(statSafe(place.keyFile("B")), false);
});

test("--send uses the SDK fee when it is under the ceiling, and stops when the estimate is over it", async () => {
  const under = workspace();
  const seen = recordingSdk();
  seen.sdk.estimateUsd = async () => {
    seen.calls.push("estimate");
    return "0.01";
  };
  writeFileSync(under.keyFile("A"), "{}\n", { mode: 0o600 });
  const harness = io(under, seen);
  const code = await main(["--send", "--kind", "create_b", "--rate-url", RATE_URL], harness.io);
  assert.equal(code, 0);
  assert.deepEqual(seen.calls, ["estimate", "execute"]);
  const saved = JSON.parse(readFileSync(under.ledgerPath, "utf8")) as {
    rows: Array<{ usd: string; hbar: string; transactionId: string; mirror: { result: string }; payee: string; rate: { source: string; at: string } }>;
  };
  assert.equal(saved.rows[0].usd, "0.01000000");
  assert.equal(saved.rows[0].hbar, "0.20000000");
  assert.equal(saved.rows[0].payee, "0.0.555");
  assert.equal(saved.rows[0].transactionId, "0.0.10968738@1700000000.1");
  assert.equal(saved.rows[0].mirror.result, "SUCCESS");
  assert.equal(saved.rows[0].rate.source, RATE_URL);
  assert.equal(saved.rows[0].rate.at, AT);
  assert.equal(statSync(under.keyFile("B")).mode & 0o777, 0o600);
  const loaded = loadKeyFile(under.keyFile("B"));
  assert.equal(loaded.publicKey.toString().length > 0, true);

  const over = workspace();
  const blocked = recordingSdk();
  blocked.sdk.estimateUsd = async () => {
    blocked.calls.push("estimate");
    return "0.06";
  };
  blocked.sdk.execute = async () => {
    blocked.calls.push("execute");
    return { transactionId: "should-not-send" };
  };
  const overHarness = io(over, blocked);
  const overCode = await main(["--send", "--kind", "create_b", "--rate-url", RATE_URL], overHarness.io);
  assert.equal(overCode, 1);
  assert.deepEqual(blocked.calls, ["estimate"]);
  assert.equal(statSafe(over.keyFile("B")), false);
});

test("hcs_message over 1024 bytes and a verdict without account B do not call execute", async () => {
  const place = workspace();
  const seen = recordingSdk();
  const harness = io(place, seen);
  const longText = "a".repeat(1025);
  const message = await main(["--send", "--kind", "hcs_message", "--text", longText, "--rate-url", RATE_URL], harness.io);
  assert.equal(message, 1);
  const verdict = await main(["--send", "--kind", "verdict_buy", "--rate-url", RATE_URL], harness.io);
  assert.equal(verdict, 1);
  assert.deepEqual(seen.calls, []);
});

test("a swapped SDK builds the mainnet transactions without a client", () => {
  const key = PrivateKey.generateECDSA();
  const created = buildMainnetTx({
    kind: "create_b",
    publicKey: key.publicKey,
    maxFeeTinybars: "100000000",
  });
  assert.equal(created.initialBalance?.toTinybars().toString(), "0");
  assert.equal(created.maxTransactionFee?.toTinybars().toString(), "100000000");

  const topic = buildMainnetTx({
    kind: "hcs_topic",
    submitKey: key.publicKey,
    maxFeeTinybars: "200000000",
  });
  assert.equal(topic.topicMemo, "vet402 x402 purchase receipts v1 mainnet");
  assert.equal(topic.adminKey, null);
  assert.equal(topic.submitKey?.toString(), key.publicKey.toString());

  const message = buildMainnetTx({
    kind: "hcs_message",
    topicId: "0.0.777",
    text: "dry-run",
    maxFeeTinybars: "10000000",
  });
  assert.equal(message.topicId?.toString(), "0.0.777");
  assert.equal(Buffer.from(message.message ?? []).toString("utf8"), "dry-run");

  const associated = buildMainnetTx({
    kind: "associate_usdc",
    accountId: PAYER,
    maxFeeTinybars: "100000000",
  });
  assert.equal(associated.accountId?.toString(), PAYER);
  assert.equal(associated.tokenIds?.[0]?.toString(), "0.0.456858");

  const paid = buildMainnetTx({
    kind: "verdict_buy",
    toAccount: "0.0.200",
    maxFeeTinybars: "10000000",
  });
  const byAccount = Object.fromEntries(
    paid.hbarTransfersList.map((row) => [row.accountId.toString(), row.amount.toTinybars().toString()]),
  );
  assert.equal(byAccount[PAYER], "-50000000");
  assert.equal(byAccount["0.0.200"], "50000000");
});

function statSafe(path: string): boolean {
  try {
    statSync(path);
    return true;
  } catch {
    return false;
  }
}

test("a failed associate is not counted, the mirror fee is the total, and the ledger file stays unchanged", async () => {
  const place = workspace();
  const body = JSON.stringify({
    rows: [
      {
        kind: "usdc-associate",
        payer: PAYER,
        payee: PAYER,
        hbar: "1.04118229",
        usd: "0.05000000",
        rate: { usdPerHbar: "0.04802233", source: "seed", at: AT },
        transactionId: "0.0.10968738@1796383657.809031760",
      },
      {
        kind: "usdc-associate",
        payer: PAYER,
        payee: "0.0.200",
        hbar: "1.04118229",
        usd: "0.05000000",
        rate: { usdPerHbar: "0.04802233", source: "seed", at: AT },
        transactionId: "0.0.10968738@1796383664.829460144",
      },
    ],
  });
  writeFileSync(place.ledgerPath, body);
  const seen = recordingSdk();
  const harness = io(place, seen, APPROVED, async (url) => {
    if (url === RATE_URL) return { ok: true, status: 200, body: rateBody() };
    if (url === "https://mirror.example/api/v1/tokens/0.0.456858") {
      return { ok: true, status: 200, body: JSON.stringify({ symbol: "USDC" }) };
    }
    if (url === "https://mirror.example/api/v1/transactions/0.0.10968738-1796383657-809031760") {
      return { ok: true, status: 200, body: JSON.stringify({ transactions: [{ result: "SUCCESS", charged_tx_fee: 104118221 }] }) };
    }
    if (url === "https://mirror.example/api/v1/transactions/0.0.10968738-1796383664-829460144") {
      return {
        ok: true,
        status: 200,
        body: JSON.stringify({ transactions: [{ result: "INSUFFICIENT_TX_FEE", charged_tx_fee: 416472 }] }),
      };
    }
    throw new Error(`unexpected fetch ${url}`);
  });
  const code = await main(["--dry", "--kind", "associate_usdc", "--account", "A", "--rate-url", RATE_URL], harness.io);
  assert.equal(code, 0);
  assert.equal(readFileSync(place.ledgerPath, "utf8"), body);
  assert.match(harness.text().out, /spent: 0\.05020000 USD\nremaining: 0\.84980000 USD\n/);
  assert.deepEqual(seen.calls, []);
});

test("two mirror successes still fill the associate count without rewriting the ledger", async () => {
  const place = workspace();
  const body = JSON.stringify({
    rows: ["0.0.10968738@1796383657.809031760", "0.0.10968738@1796383664.829460144"].map((transactionId) => ({
      kind: "usdc-associate",
      payer: PAYER,
      payee: PAYER,
      hbar: "1.04118229",
      usd: "0.01000000",
      rate: { usdPerHbar: "0.04802233", source: "seed", at: AT },
      transactionId,
    })),
  });
  writeFileSync(place.ledgerPath, body);
  const seen = recordingSdk();
  const harness = io(place, seen, APPROVED, async (url) => {
    if (url === RATE_URL) return { ok: true, status: 200, body: rateBody() };
    if (url === "https://mirror.example/api/v1/tokens/0.0.456858") {
      return { ok: true, status: 200, body: JSON.stringify({ symbol: "USDC" }) };
    }
    if (url.startsWith("https://mirror.example/api/v1/transactions/")) {
      return { ok: true, status: 200, body: JSON.stringify({ transactions: [{ result: "SUCCESS", charged_tx_fee: 104118221 }] }) };
    }
    throw new Error(`unexpected fetch ${url}`);
  });
  const code = await main(["--dry", "--kind", "associate_usdc", "--account", "A", "--rate-url", RATE_URL], harness.io);
  assert.equal(code, 1);
  assert.equal(harness.text().err, "refusing to send: count\n");
  assert.equal(readFileSync(place.ledgerPath, "utf8"), body);
  assert.deepEqual(seen.calls, []);
});

test("a send stops when actual fees plus the estimate pass $0.90 and does not call execute", async () => {
  const place = workspace();
  const body = JSON.stringify({
    rows: [
      {
        kind: "hcs-topic",
        payer: PAYER,
        payee: "0.0.topic",
        hbar: "0.20000000",
        usd: "0.01000000",
        actualUsd: "0.86000000",
        result: "SUCCESS",
        rate: { usdPerHbar: "0.05000000", source: "seed", at: AT },
      },
    ],
  });
  writeFileSync(place.ledgerPath, body);
  const seen = recordingSdk();
  const harness = io(place, seen);
  const code = await main(["--send", "--kind", "create_b", "--rate-url", RATE_URL], harness.io);
  assert.equal(code, 1);
  assert.equal(harness.text().err, "refusing to send: cap\n");
  assert.deepEqual(seen.calls, []);
  assert.equal(readFileSync(place.ledgerPath, "utf8"), body);
});

test("execute sets max fee to 1.25 times the estimate, rounded up, and records the estimate", async () => {
  const place = workspace();
  writeFileSync(place.keyFile("A"), "{}\n", { mode: 0o600 });
  const seen = recordingSdk();
  seen.sdk.estimateUsd = async () => {
    seen.calls.push("estimate");
    return "0.017";
  };
  const seconds = Date.parse(AT) / 1000;
  const harness = io(place, seen, APPROVED, async (url) => {
    if (url === RATE_URL) {
      return {
        ok: true,
        status: 200,
        body: JSON.stringify({
          current_rate: { cent_equivalent: 4802233, hbar_equivalent: 1000000, expiration_time: 1798761600 },
          timestamp: `${seconds}.000000000`,
        }),
      };
    }
    if (url.startsWith("https://mirror.example/api/v1/transactions/")) {
      return { ok: true, status: 200, body: JSON.stringify({ transactions: [{ result: "SUCCESS", charged_tx_fee: 10000000 }] }) };
    }
    throw new Error(`unexpected fetch ${url}`);
  });
  const code = await main(["--send", "--kind", "create_b", "--rate-url", RATE_URL], harness.io);
  assert.equal(code, 0);
  assert.equal(seen.ops[0]?.maxFeeTinybars, "44250248");
  const saved = JSON.parse(readFileSync(place.ledgerPath, "utf8")) as {
    rows: Array<{ hbar: string; usd: string; result: string; actualHbar: string; actualUsd: string }>;
  };
  assert.equal(saved.rows[0].hbar, "0.35400198");
  assert.equal(saved.rows[0].usd, "0.01700000");
  assert.equal(saved.rows[0].result, "SUCCESS");
  assert.equal(saved.rows[0].actualHbar, "0.10000000");
  assert.equal(saved.rows[0].actualUsd, "0.00480224");
});
