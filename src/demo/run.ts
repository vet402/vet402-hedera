import { gate } from "../boot/network.ts";

const MINUTE_MS = 60_000;
const STAGES = ["trial", "allow", "agent", "mirror"] as const;
const ACCOUNTS = ["0.0.11697046", "0.0.11697054"] as const;

export type DemoStageName = (typeof STAGES)[number];

export type DemoAccount = {
  found: boolean;
  balance: bigint | null;
};

export type DemoIo = {
  env: { HEDERA_NETWORK?: string };
  now: () => Date;
  lastAcceptedAt: () => number | null;
  remember: (at: number) => void;
  filesExist: () => { A: boolean; B: boolean };
  mirrorAccount: (accountId: string) => Promise<DemoAccount>;
  submitStage: (stage: DemoStageName) => Promise<string>;
  openKeyFile: () => void;
  canPay?: () => boolean;
};

export type DemoRunResult =
  | { status: 429 }
  | { status: 503 }
  | {
      status: 200;
      stages: Array<{ stage: DemoStageName; transactionId: string } | { stage: DemoStageName; waiting: true }>;
    };

export async function demoRun(io: DemoIo): Promise<DemoRunResult> {
  gate(io.env);

  const now = io.now().getTime();
  const last = io.lastAcceptedAt();
  if (last !== null && now - last < MINUTE_MS) return { status: 429 };
  io.remember(now);

  if (io.canPay === undefined) {
    const files = io.filesExist();
    if (!files.A || !files.B) return waiting();
  }

  let accounts: DemoAccount[];
  try {
    accounts = await Promise.all(ACCOUNTS.map((accountId) => io.mirrorAccount(accountId)));
  } catch {
    if (io.canPay !== undefined && !io.canPay()) return { status: 503 };
    return waiting();
  }
  if (io.canPay !== undefined && !io.canPay()) return { status: 503 };
  if (!accounts.every(payable)) return waiting();

  const stages: Array<{ stage: DemoStageName; transactionId: string }> = [];
  for (const stage of STAGES) {
    stages.push({ stage, transactionId: await io.submitStage(stage) });
  }
  return { status: 200, stages };
}

function payable(account: DemoAccount): boolean {
  return account.found && account.balance !== null && account.balance > 0n;
}

function waiting(): DemoRunResult {
  return {
    status: 200,
    stages: STAGES.map((stage) => ({ stage, waiting: true })),
  };
}
