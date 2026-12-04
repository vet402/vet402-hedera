import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { fileURLToPath } from "node:url";
import { gate } from "../boot/network.ts";
import { demoRun, type DemoIo } from "../demo/run.ts";
import { VetDeliveryPolicy } from "../policy/VetDeliveryPolicy.ts";

const PAGE = fileURLToPath(new URL("../../public/hedera.html", import.meta.url));

type StoredVerdict = {
  verdict: "ALLOW" | "UNPROVEN" | "BLOCK";
  expiresAt: string;
};

const HOOK = {
  context: {},
  rawParams: { url: "https://fixture.example/seller" },
  client: {},
  toolType: "transaction" as const,
};

function verdictForPolicy(stored: StoredVerdict, now: Date): StoredVerdict["verdict"] | "unused" {
  const expires = Date.parse(stored.expiresAt);
  if (Number.isNaN(expires) || now.getTime() >= expires) return "unused";
  return stored.verdict;
}

export async function agentSignaturesForVerdict(stored: StoredVerdict, now: Date): Promise<number> {
  const verdict = verdictForPolicy(stored, now);
  if (verdict === "unused") return 0;

  const policy = new VetDeliveryPolicy({
    readVerdict: () => verdict,
    verifyNow: async () => verdict,
    withinCaps: () => true,
  });
  try {
    await policy.preToolExecutionHook(HOOK, "transfer_hbar_tool");
  } catch {
    return 0;
  }
  return 1;
}

export async function blockSpySignatures(): Promise<{
  signatures: number;
  verifyNowCalls: number;
  keyOpened: boolean;
}> {
  let verifyNowCalls = 0;
  let signatures = 0;
  const policy = new VetDeliveryPolicy({
    readVerdict: () => "BLOCK",
    verifyNow: async () => {
      verifyNowCalls += 1;
      return "BLOCK";
    },
    withinCaps: () => true,
  });
  try {
    await policy.preToolExecutionHook(HOOK, "transfer_hbar_tool");
    signatures += 1;
  } catch {
    signatures += 0;
  }
  return { signatures, verifyNowCalls, keyOpened: false };
}

export async function judgeCheck(): Promise<{ ok: boolean; keyOpened: boolean; sceneA: boolean }> {
  const expired = await agentSignaturesForVerdict(
    { verdict: "ALLOW", expiresAt: "2026-12-05T03:00:00.000Z" },
    new Date("2026-12-05T03:00:00.000Z"),
  );
  const spy = await blockSpySignatures();
  const demo = await judgeDemo();
  const page = readFileSync(PAGE, "utf8");
  const sceneA = /scene\s*a/i.test(page);
  const pageReady =
    page.includes("Judge box") &&
    page.includes("hashscan.io/testnet") &&
    page.includes('id="try"') &&
    page.includes("agent pays");
  const keyOpened = spy.keyOpened || demo.keyOpened;
  const ok =
    expired === 0 &&
    spy.signatures === 0 &&
    spy.verifyNowCalls === 0 &&
    demo.ok &&
    !sceneA &&
    pageReady &&
    !keyOpened;
  return { ok, keyOpened, sceneA };
}

async function judgeDemo(): Promise<{ ok: boolean; keyOpened: boolean }> {
  let keyOpened = false;
  let last: number | null = null;
  const io: DemoIo = {
    env: { HEDERA_NETWORK: "testnet" },
    now: () => new Date("2026-12-04T03:00:00.000Z"),
    lastAcceptedAt: () => last,
    remember(at: number) {
      last = at;
    },
    filesExist: () => ({ A: false, B: false }),
    async mirrorAccount() {
      throw new Error("mirror read");
    },
    async submitStage() {
      throw new Error("payment sent");
    },
    openKeyFile() {
      keyOpened = true;
    },
  };
  const first = await demoRun(io);
  const second = await demoRun(io);
  const ok =
    !keyOpened &&
    second.status === 429 &&
    first.status === 200 &&
    first.stages.every((stage) => "waiting" in stage && stage.waiting === true);
  return { ok, keyOpened };
}

function isDirectRun(): boolean {
  const entry = process.argv[1];
  if (entry === undefined) return false;
  return import.meta.url === pathToFileURL(entry).href;
}

if (isDirectRun()) {
  const network = process.env.HEDERA_NETWORK;
  if (network !== undefined) {
    try {
      gate({ HEDERA_NETWORK: network });
    } catch {
      process.stderr.write("refusing to start\n");
      process.exit(1);
    }
  }
  const result = await judgeCheck();
  if (!result.ok || result.keyOpened || result.sceneA) {
    process.stderr.write("judge-check:hedera fail\n");
    process.exit(1);
  }
  process.stdout.write("judge-check:hedera pass\n");
}
