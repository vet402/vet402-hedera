import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { MainnetStopped, assessSpend, commitSpend } from "../../src/mainnet/budget.ts";

const PAYER = "0.0.10968738";
const RATE = { usdPerHbar: "1.00", source: "fixture-rate", at: "2026-12-03T00:00:00.000Z" };

function ledgerFile(): string {
  return join(mkdtempSync(join(tmpdir(), "vet402-mainnet-")), "mainnet_ledger.json");
}

function writeRows(path: string, rows: Array<Record<string, unknown>>): void {
  writeFileSync(path, JSON.stringify({ rows }));
}

function row(kind: string, payee: string, usd: string): Record<string, unknown> {
  return {
    kind,
    payer: PAYER,
    payee,
    hbar: "0.10000000",
    usd,
    result: "SUCCESS",
    rate: { usdPerHbar: "1.00000000", source: "seed", at: "2026-12-03T00:00:00.000Z" },
  };
}

test("stops before a new row when the ledger plus the estimate is over $0.90", () => {
  const path = ledgerFile();
  writeRows(path, [row("hcs-topic", "0.0.topic", "0.81")]);
  const before = readFileSync(path, "utf8");
  assert.throws(
    () =>
      assessSpend({
        kind: "third-party-check",
        payee: "0.0.50",
        hbar: "0.10",
        rate: RATE,
        ledgerPath: path,
      }),
    (error: unknown) => error instanceof MainnetStopped && error.reason === "cap",
  );
  assert.equal(readFileSync(path, "utf8"), before);
});

test("allows a spend that lands exactly on $0.90", () => {
  const path = ledgerFile();
  writeRows(path, [row("hcs-topic", "0.0.topic", "0.80")]);
  const quote = assessSpend({
    kind: "third-party-check",
    payee: "0.0.50",
    hbar: "0.10",
    rate: RATE,
    ledgerPath: path,
  });
  assert.equal(quote.usd, "0.10000000");
  assert.equal(quote.payer, PAYER);
});

test("stops on a kind outside the approved payees and does not write the ledger", () => {
  const path = ledgerFile();
  assert.throws(
    () =>
      assessSpend({
        kind: "facilitator",
        payee: "0.0.10968738",
        hbar: "0.01",
        rate: RATE,
        ledgerPath: path,
      }),
    (error: unknown) => error instanceof MainnetStopped && error.reason === "allowlist",
  );
  assert.equal(existsSync(path), false);
});

test("converts HBAR with the caller rate and records that rate's source and time", () => {
  const path = ledgerFile();
  writeRows(path, [row("account-b-create", "0.0.200", "0.05000000")]);
  const quote = commitSpend({
    kind: "verdict-purchase",
    payee: "0.0.200",
    hbar: "0.5",
    rate: { usdPerHbar: "0.0543", source: "hedera fee table", at: "2026-12-03T04:05:06.000Z" },
    ledgerPath: path,
  });
  assert.equal(quote.usd, "0.02715000");
  const saved = JSON.parse(readFileSync(path, "utf8")) as {
    rows: Array<{ usd: string; rate: { usdPerHbar: string; source: string; at: string }; payer: string }>;
  };
  const verdict = saved.rows[1];
  assert.equal(verdict.usd, "0.02715000");
  assert.equal(verdict.rate.usdPerHbar, "0.0543");
  assert.equal(verdict.rate.source, "hedera fee table");
  assert.equal(verdict.rate.at, "2026-12-03T04:05:06.000Z");
  assert.equal(verdict.payer, PAYER);
});

test("stops a verdict purchase that is not 0.5 HBAR to the created account B", () => {
  const path = ledgerFile();
  writeRows(path, [row("account-b-create", "0.0.200", "0.05000000")]);
  assert.throws(
    () =>
      assessSpend({
        kind: "verdict-purchase",
        payee: "0.0.201",
        hbar: "0.5",
        rate: RATE,
        ledgerPath: path,
      }),
    (error: unknown) => error instanceof MainnetStopped && error.reason === "allowlist",
  );
  assert.throws(
    () =>
      assessSpend({
        kind: "verdict-purchase",
        payee: "0.0.200",
        hbar: "0.6",
        rate: { usdPerHbar: "0.10", source: "fixture-rate", at: "2026-12-03T00:00:00.000Z" },
        ledgerPath: path,
      }),
    (error: unknown) => error instanceof MainnetStopped && error.reason === "amount",
  );

  const five = ledgerFile();
  writeRows(five, [
    row("account-b-create", "0.0.200", "0.05000000"),
    ...Array.from({ length: 5 }, () => row("verdict-purchase", "0.0.200", "0.02000000")),
  ]);
  assert.throws(
    () =>
      assessSpend({
        kind: "verdict-purchase",
        payee: "0.0.200",
        hbar: "0.5",
        rate: { usdPerHbar: "0.10", source: "fixture-rate", at: "2026-12-03T00:00:00.000Z" },
        ledgerPath: five,
      }),
    (error: unknown) => error instanceof MainnetStopped && error.reason === "count",
  );
});

test("stops the third verify-now trial and a trial over $0.05", () => {
  const path = ledgerFile();
  writeRows(path, [
    row("verify-now", "0.0.61", "0.05000000"),
    row("verify-now", "0.0.62", "0.05000000"),
  ]);
  assert.throws(
    () =>
      assessSpend({
        kind: "verify-now",
        payee: "0.0.63",
        hbar: "0.01",
        rate: RATE,
        ledgerPath: path,
      }),
    (error: unknown) => error instanceof MainnetStopped && error.reason === "count",
  );

  const fresh = ledgerFile();
  assert.throws(
    () =>
      assessSpend({
        kind: "verify-now",
        payee: "0.0.63",
        hbar: "0.06",
        rate: RATE,
        ledgerPath: fresh,
      }),
    (error: unknown) => error instanceof MainnetStopped && error.reason === "amount",
  );
});

test("stops a third-party check over $0.10 and a second third-party check", () => {
  const path = ledgerFile();
  assert.throws(
    () =>
      assessSpend({
        kind: "third-party-check",
        payee: "0.0.50",
        hbar: "0.11",
        rate: RATE,
        ledgerPath: path,
      }),
    (error: unknown) => error instanceof MainnetStopped && error.reason === "amount",
  );
  writeRows(path, [row("third-party-check", "0.0.50", "0.10000000")]);
  assert.throws(
    () =>
      assessSpend({
        kind: "third-party-check",
        payee: "0.0.51",
        hbar: "0.01",
        rate: RATE,
        ledgerPath: path,
      }),
    (error: unknown) => error instanceof MainnetStopped && error.reason === "count",
  );
});

test("stops the 251st HCS message, the second topic, the third associate, and the second account B", () => {
  const messages = ledgerFile();
  writeRows(
    messages,
    Array.from({ length: 250 }, (_, index) => row("hcs-message", `0.0.msg${index}`, "0.00080000")),
  );
  assert.throws(
    () =>
      assessSpend({
        kind: "hcs-message",
        payee: "0.0.topic",
        hbar: "0.0008",
        rate: RATE,
        ledgerPath: messages,
      }),
    (error: unknown) => error instanceof MainnetStopped && error.reason === "count",
  );

  const topic = ledgerFile();
  writeRows(topic, [row("hcs-topic", "0.0.topic", "0.01000000")]);
  assert.throws(
    () =>
      assessSpend({
        kind: "hcs-topic",
        payee: "0.0.topic",
        hbar: "0.01",
        rate: RATE,
        ledgerPath: topic,
      }),
    (error: unknown) => error instanceof MainnetStopped && error.reason === "count",
  );

  const associates = ledgerFile();
  writeRows(associates, [
    row("usdc-associate", PAYER, "0.05000000"),
    row("usdc-associate", "0.0.200", "0.05000000"),
  ]);
  assert.throws(
    () =>
      assessSpend({
        kind: "usdc-associate",
        payee: PAYER,
        hbar: "0.01",
        rate: RATE,
        ledgerPath: associates,
      }),
    (error: unknown) => error instanceof MainnetStopped && error.reason === "count",
  );

  const created = ledgerFile();
  writeRows(created, [row("account-b-create", "0.0.200", "0.05000000")]);
  assert.throws(
    () =>
      assessSpend({
        kind: "account-b-create",
        payee: "0.0.201",
        hbar: "0.05",
        rate: RATE,
        ledgerPath: created,
      }),
    (error: unknown) => error instanceof MainnetStopped && error.reason === "count",
  );
});

test("refuses a rate that has no source or no time", () => {
  const path = ledgerFile();
  assert.throws(
    () =>
      assessSpend({
        kind: "hcs-topic",
        payee: "0.0.topic",
        hbar: "0.01",
        rate: { usdPerHbar: "1.00", source: "", at: "2026-12-03T00:00:00.000Z" },
        ledgerPath: path,
      }),
    (error: unknown) => error instanceof MainnetStopped && error.reason === "rate",
  );
  assert.throws(
    () =>
      assessSpend({
        kind: "hcs-topic",
        payee: "0.0.topic",
        hbar: "0.01",
        rate: { usdPerHbar: "1.00", source: "fixture-rate", at: "" },
        ledgerPath: path,
      }),
    (error: unknown) => error instanceof MainnetStopped && error.reason === "rate",
  );
});

test("a failed usdc associate does not consume the two-associate count", () => {
  const path = ledgerFile();
  writeRows(path, [
    row("usdc-associate", PAYER, "0.01000000"),
    {
      ...row("usdc-associate", "0.0.200", "0.05000000"),
      result: "INSUFFICIENT_TX_FEE",
      actualUsd: "0.00020000",
    },
  ]);
  const quote = assessSpend({
    kind: "usdc-associate",
    payee: PAYER,
    hbar: "0.01",
    rate: RATE,
    ledgerPath: path,
  });
  assert.equal(quote.usd, "0.01000000");
});

test("the running total uses actualUsd instead of the estimate", () => {
  const high = ledgerFile();
  writeRows(high, [{ ...row("hcs-topic", "0.0.topic", "0.01000000"), actualUsd: "0.86000000" }]);
  assert.throws(
    () =>
      assessSpend({
        kind: "third-party-check",
        payee: "0.0.50",
        hbar: "0.05",
        rate: RATE,
        ledgerPath: high,
      }),
    (error: unknown) => error instanceof MainnetStopped && error.reason === "cap",
  );

  const low = ledgerFile();
  writeRows(low, [{ ...row("hcs-topic", "0.0.topic", "0.86000000"), actualUsd: "0.10000000" }]);
  const quote = assessSpend({
    kind: "third-party-check",
    payee: "0.0.50",
    hbar: "0.10",
    rate: RATE,
    ledgerPath: low,
  });
  assert.equal(quote.usd, "0.10000000");
});

test("a usdc associate at $0.07 is allowed and one at $0.08 stops", () => {
  const path = ledgerFile();
  const quote = assessSpend({
    kind: "usdc-associate",
    payee: PAYER,
    hbar: "0.07",
    rate: RATE,
    ledgerPath: path,
  });
  assert.equal(quote.usd, "0.07000000");
  assert.throws(
    () =>
      assessSpend({
        kind: "usdc-associate",
        payee: PAYER,
        hbar: "0.08",
        rate: RATE,
        ledgerPath: path,
      }),
    (error: unknown) => error instanceof MainnetStopped && error.reason === "amount",
  );
});
