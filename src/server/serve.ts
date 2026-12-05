import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { gate, BootRefused } from "../boot/network.ts";
import { demoRun, type DemoIo } from "../demo/run.ts";
import { readMirrorAccount } from "../live/mirror.ts";
import { paidVerdict } from "../verdict/paid.ts";

let lastDemoAt: number | null = null;

export const UNPAID_VERDICT_OFFER = {
  x402Version: 1,
  accepts: [
    {
      scheme: "exact",
      network: "hedera-testnet",
      payTo: "0.0.11697046",
      maxAmountRequired: "100000",
      asset: "HBAR",
      resource: "/api/hedera/verdict",
    },
  ],
  note: "payment acceptance is not live on this public host",
} as const;

export async function dispatch(
  method: string,
  rawUrl: string,
  demo?: DemoIo,
): Promise<{ status: number; body: string; contentType: string }> {
  const refused = refuseForeignNetwork();
  if (refused !== null) return refused;

  const url = new URL(rawUrl, "http://127.0.0.1");
  const path = url.pathname;

  if (method === "GET" && path === "/hedera") {
    return {
      status: 200,
      body: readHederaPage(),
      contentType: "text/html; charset=utf-8",
    };
  }

  if (method === "GET" && path === "/api/hedera/verdict") {
    const result = paidVerdict({
      payment: null,
      issuedAt: "2026-12-04T03:00:00.000Z",
      verdict: "UNPROVEN",
      paidTests30d: 0,
      delivered30d: 0,
      lastDeliveredAt: null,
      evidence: [],
      signer: {
        id: "unpaid",
        sign() {
          throw new Error("signed before payment");
        },
      },
    });
    return {
      status: result.status,
      body: JSON.stringify(result.status === 402 ? UNPAID_VERDICT_OFFER : result.body),
      contentType: "application/json; charset=utf-8",
    };
  }

  if (method === "POST" && path === "/api/hedera/demo/run") {
    try {
      const result = await demoRun(demo ?? serverDemoIo());
      const body =
        result.status === 429
          ? "{}"
          : result.status === 503
            ? JSON.stringify({ waiting: true })
            : JSON.stringify(result);
      return {
        status: result.status,
        body,
        contentType: "application/json; charset=utf-8",
      };
    } catch (error) {
      if (error instanceof BootRefused) {
        return {
          status: 403,
          body: JSON.stringify({ error: "refusing to start" }),
          contentType: "application/json; charset=utf-8",
        };
      }
      throw error;
    }
  }

  return { status: 404, body: "", contentType: "text/plain; charset=utf-8" };
}

function serverDemoIo(): DemoIo {
  return {
    env: { HEDERA_NETWORK: process.env.HEDERA_NETWORK ?? "testnet" },
    now: () => new Date(),
    lastAcceptedAt: () => lastDemoAt,
    remember(at: number) {
      lastDemoAt = at;
    },
    filesExist() {
      throw new Error("key file checked");
    },
    mirrorAccount: readMirrorAccount,
    canPay: operatorConfigured,
    async submitStage() {
      throw new Error("payment sent");
    },
    openKeyFile() {
      throw new Error("key opened");
    },
  };
}

function operatorConfigured(): boolean {
  const id = process.env.HEDERA_OPERATOR_ID;
  const key = process.env.HEDERA_OPERATOR_KEY;
  return typeof id === "string" && id.length > 0 && typeof key === "string" && key.length > 0;
}

function refuseForeignNetwork(): { status: number; body: string; contentType: string } | null {
  try {
    gate({ HEDERA_NETWORK: process.env.HEDERA_NETWORK });
  } catch (error) {
    if (error instanceof BootRefused) {
      return {
        status: 403,
        body: JSON.stringify({ error: "refusing to start" }),
        contentType: "application/json; charset=utf-8",
      };
    }
    throw error;
  }
  return null;
}

function readHederaPage(): string {
  const candidates = [
    fileURLToPath(new URL("../../public/hedera.html", import.meta.url)),
    join(process.cwd(), "public", "hedera.html"),
  ];
  let lastError: unknown;
  for (const candidate of candidates) {
    try {
      return readFileSync(candidate, "utf8");
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError;
}

function isDirectRun(): boolean {
  const entry = process.argv[1];
  if (entry === undefined || !entry.endsWith("serve.ts")) return false;
  return import.meta.url === pathToFileURL(entry).href;
}

if (isDirectRun()) {
  const port = Number(process.env.PORT);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    process.stderr.write("PORT is required\n");
    process.exit(1);
  }
  const network = process.env.HEDERA_NETWORK;
  if (network !== undefined) {
    try {
      gate({ HEDERA_NETWORK: network });
    } catch {
      process.stderr.write("refusing to start\n");
      process.exit(1);
    }
  }

  const server = createServer(async (request, response) => {
    const host = request.headers.host ?? "127.0.0.1";
    const result = await dispatch(request.method ?? "GET", `http://${host}${request.url ?? "/"}`);
    response.writeHead(result.status, { "content-type": result.contentType });
    response.end(result.body);
  });
  server.listen(port, "127.0.0.1");
}
