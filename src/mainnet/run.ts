import { homedir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { BootRefused, gate, type BootEnv } from "../boot/network.ts";
import {
  assessSpend,
  DEFAULT_LEDGER_PATH,
  MainnetStopped,
  type HbarUsdRate,
} from "./budget.ts";
import { OPERATOR_KINDS, runOperatorPath, type OperatorIo } from "./path.ts";

export type RunInput = {
  kind: string;
  payee: string;
  hbar: string;
  rate: HbarUsdRate;
  env: BootEnv;
  dry: boolean;
  ledgerPath: string;
  execute: () => void | Promise<void>;
  stdout: (line: string) => void;
};

export type RunPlan = {
  network: "mainnet";
  payee: string;
  hbar: string;
  usd: string;
};

export async function runMainnet(input: RunInput): Promise<RunPlan> {
  const network = gate(input.env);
  if (network !== "mainnet") throw new MainnetStopped("allowlist");
  if (!input.dry) throw new MainnetStopped("send");

  const quote = assessSpend({
    kind: input.kind,
    payee: input.payee,
    hbar: input.hbar,
    rate: input.rate,
    ledgerPath: input.ledgerPath,
  });
  input.stdout(`network: ${network}\npayee: ${quote.payee}\namount: ${quote.hbar} HBAR (${quote.usd} USD)\n`);
  return { network, payee: quote.payee, hbar: quote.hbar, usd: quote.usd };
}

export type MainIo = OperatorIo & {
  execute: () => void | Promise<void>;
};

export async function main(argv: string[], io: MainIo): Promise<number> {
  const dry = argv.includes("--dry");
  const send = argv.includes("--send");
  if (dry === send) {
    io.stderr("refusing to send\n");
    return 1;
  }

  const kind = flag(argv, "--kind");
  if (kind !== undefined && (OPERATOR_KINDS as readonly string[]).includes(kind)) {
    try {
      await runOperatorPath(argv, io);
    } catch (error) {
      if (error instanceof MainnetStopped || error instanceof BootRefused) {
        const reason = error instanceof MainnetStopped ? `: ${error.reason}` : "";
        io.stderr(`refusing to send${reason}\n`);
        return 1;
      }
      throw error;
    }
    return 0;
  }

  if (!dry) {
    io.stderr("refusing to send\n");
    return 1;
  }

  const legacyKind = kind;
  const payee = flag(argv, "--payee");
  const hbar = flag(argv, "--hbar");
  const usdPerHbar = flag(argv, "--rate");
  const source = flag(argv, "--rate-source");
  const at = flag(argv, "--rate-at");
  if (
    legacyKind === undefined ||
    payee === undefined ||
    hbar === undefined ||
    usdPerHbar === undefined ||
    source === undefined ||
    at === undefined
  ) {
    io.stderr("refusing to send\n");
    return 1;
  }

  try {
    await runMainnet({
      kind: legacyKind,
      payee,
      hbar,
      rate: { usdPerHbar, source, at },
      env: io.env,
      dry: true,
      ledgerPath: io.ledgerPath,
      execute: io.execute,
      stdout: io.stdout,
    });
  } catch (error) {
    if (error instanceof MainnetStopped || error instanceof BootRefused) {
      io.stderr("refusing to send\n");
      return 1;
    }
    throw error;
  }
  return 0;
}

function flag(argv: string[], name: string): string | undefined {
  const index = argv.indexOf(name);
  if (index < 0) return undefined;
  const value = argv[index + 1];
  if (value === undefined || value.startsWith("--")) return undefined;
  return value;
}

function isDirectRun(): boolean {
  const entry = process.argv[1];
  if (entry === undefined) return false;
  return import.meta.url === pathToFileURL(entry).href;
}

if (isDirectRun()) {
  const env = {
    HEDERA_NETWORK: process.env.HEDERA_NETWORK,
    VET402_MAINNET_APPROVED: process.env.VET402_MAINNET_APPROVED,
    VET402_MAINNET_CAP_USD: process.env.VET402_MAINNET_CAP_USD,
  };
  const keyFile = (which: "A" | "B") => join(homedir(), ".vet402-hedera", `mainnet_${which}.json`);
  const { createLiveSdk } = await import("./sdk.ts");
  const code = await main(process.argv.slice(2), {
    env,
    ledgerPath: DEFAULT_LEDGER_PATH,
    stdout(chunk) {
      process.stdout.write(chunk);
    },
    stderr(chunk) {
      process.stderr.write(chunk);
    },
    execute() {
      throw new MainnetStopped("send");
    },
    async fetchText(url) {
      const response = await fetch(url);
      return { ok: response.ok, status: response.status, body: await response.text() };
    },
    sdk: createLiveSdk(env, keyFile),
    keyFile,
    now: () => new Date().toISOString(),
  });
  process.exit(code);
}
