import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { handle } from "../../api/live.ts";

const seller = "https://fixture.example/seller";
const MIRROR = [
  "https://testnet.mirrornode.hedera.com/api/v1/accounts/0.0.11697046",
  "https://testnet.mirrornode.hedera.com/api/v1/accounts/0.0.11697054",
];

describe("the Vercel entry", { concurrency: false }, () => {
  test("serves /hedera and an unpaid verdict", async () => {
    const page = await handle(new Request("http://127.0.0.1/hedera"));
    assert.equal(page.status, 200);
    assert.equal(page.headers.get("content-type")?.startsWith("text/html"), true);
    const html = await page.text();
    assert.match(html, /Judge box/);
    assert.equal(/scene\s*a/i.test(html), false);

    const verdict = await handle(
      new Request(`http://127.0.0.1/api/hedera/verdict?url=${encodeURIComponent(seller)}`),
    );
    assert.equal(verdict.status, 402);
    assert.equal(verdict.headers.get("content-type")?.startsWith("application/json"), true);
    assert.deepEqual(await verdict.json(), { priceHbar: "0.001", asset: "HBAR" });
  });

  test("a rewrite that passes path still serves the page and the unpaid verdict", async () => {
    const page = await handle(new Request("http://127.0.0.1/api/live?path=/hedera"));
    assert.equal(page.status, 200);
    assert.match(await page.text(), /id="try"/);

    const verdict = await handle(
      new Request(
        `http://127.0.0.1/api/live?path=/api/hedera/verdict&url=${encodeURIComponent(seller)}`,
      ),
    );
    assert.equal(verdict.status, 402);
    assert.deepEqual(await verdict.json(), { priceHbar: "0.001", asset: "HBAR" });
  });

  test("without operator env, the demo reads the mirror, returns 503 waiting, and then rate-limits", async () => {
    const network = process.env.HEDERA_NETWORK;
    const operatorId = process.env.HEDERA_OPERATOR_ID;
    const operatorKey = process.env.HEDERA_OPERATOR_KEY;
    const originalFetch = globalThis.fetch;
    const urls: string[] = [];
    process.env.HEDERA_NETWORK = "mainnet";
    delete process.env.HEDERA_OPERATOR_ID;
    delete process.env.HEDERA_OPERATOR_KEY;
    globalThis.fetch = async (input) => {
      urls.push(String(input));
      return new Response(JSON.stringify({ balance: { balance: 10_000_000_000 } }), { status: 200 });
    };

    try {
      const refused = await handle(new Request("http://127.0.0.1/api/hedera/demo/run", { method: "POST" }));
      assert.equal(refused.status, 403);
      assert.deepEqual(await refused.json(), { error: "refusing to start" });
      assert.deepEqual(urls, []);

      process.env.HEDERA_NETWORK = "testnet";
      const first = await handle(new Request("http://127.0.0.1/api/hedera/demo/run", { method: "POST" }));
      assert.equal(first.status, 503);
      assert.deepEqual(await first.json(), { waiting: true });
      assert.deepEqual(urls, MIRROR);

      const second = await handle(new Request("http://127.0.0.1/api/hedera/demo/run", { method: "POST" }));
      assert.equal(second.status, 429);
      assert.deepEqual(await second.json(), {});
      assert.deepEqual(urls, MIRROR);
    } finally {
      globalThis.fetch = originalFetch;
      if (network === undefined) delete process.env.HEDERA_NETWORK;
      else process.env.HEDERA_NETWORK = network;
      if (operatorId === undefined) delete process.env.HEDERA_OPERATOR_ID;
      else process.env.HEDERA_OPERATOR_ID = operatorId;
      if (operatorKey === undefined) delete process.env.HEDERA_OPERATOR_KEY;
      else process.env.HEDERA_OPERATOR_KEY = operatorKey;
    }
  });
});
