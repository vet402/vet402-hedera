import { gate } from "../boot/network.ts";
import { ACCOUNTS, readMirrorAccount, testnetKeyFilesExist, type MirrorAccount } from "../live/testnet.ts";
import { readStatusFile, seqLine, upsertSeq, writeStatusFile } from "../live/status.ts";

export type MirrorMessage = {
  sequence_number: number;
  message: string;
};

export type VerifyRow = {
  sequence: number;
  message: string;
};

export type VerifyIo = {
  env: { HEDERA_NETWORK?: string };
  statusText: () => string;
  saveStatus: (text: string) => void;
  filesExist: () => { A: boolean; B: boolean };
  mirrorAccount: (accountId: string) => Promise<MirrorAccount>;
  readMirror: (topicId: string) => Promise<MirrorMessage[]>;
};

export function auditRowsMatch(verifyRows: VerifyRow[], mirrorRows: MirrorMessage[]): boolean {
  if (verifyRows.length !== mirrorRows.length) return false;
  const decoded = new Map<number, string>();
  for (const row of mirrorRows) {
    if (decoded.has(row.sequence_number)) return false;
    decoded.set(row.sequence_number, Buffer.from(row.message, "base64").toString("utf8"));
  }
  return verifyRows.every((row) => decoded.get(row.sequence) === row.message);
}

export async function runMirrorVerify(
  io: VerifyIo = realVerifyIo(),
): Promise<{ waiting: true } | { topicId: string; rows: VerifyRow[] }> {
  gate(io.env);

  const topicLine = seqLine(io.statusText(), 8);
  if (!topicLine?.startsWith("seq 8 topic ")) return markWaiting(io);

  const files = io.filesExist();
  if (!files.A || !files.B) return markWaiting(io);

  try {
    const accountA = await io.mirrorAccount(ACCOUNTS.A);
    const accountB = await io.mirrorAccount(ACCOUNTS.B);
    if (!payable(accountA) || !payable(accountB)) return markWaiting(io);
  } catch {
    return markWaiting(io);
  }

  const topicId = topicLine.slice("seq 8 topic ".length).trim();
  const mirrorRows = await io.readMirror(topicId);
  const rows = mirrorRows
    .map((row) => ({
      sequence: row.sequence_number,
      message: Buffer.from(row.message, "base64").toString("utf8"),
    }))
    .sort((left, right) => left.sequence - right.sequence);
  return { topicId, rows };
}

function realVerifyIo(): VerifyIo {
  return {
    env: process.env,
    statusText: readStatusFile,
    saveStatus: writeStatusFile,
    filesExist: testnetKeyFilesExist,
    mirrorAccount: readMirrorAccount,
    readMirror: readTopicMessages,
  };
}

async function readTopicMessages(topicId: string): Promise<MirrorMessage[]> {
  const rows: MirrorMessage[] = [];
  let path = `https://testnet.mirrornode.hedera.com/api/v1/topics/${topicId}/messages?limit=100`;
  while (path.length > 0) {
    const response = await fetch(path);
    if (response.status === 404) throw new Error("topic is not on the mirror");
    if (!response.ok) throw new Error("mirror unavailable");
    const body = (await response.json()) as {
      messages?: MirrorMessage[];
      links?: { next?: string | null };
    };
    rows.push(...(body.messages ?? []));
    path = body.links?.next ? `https://testnet.mirrornode.hedera.com${body.links.next}` : "";
  }
  return rows;
}

function payable(account: MirrorAccount): boolean {
  return account.found && account.balance !== null && account.balance > 0n;
}

function markWaiting(io: VerifyIo): { waiting: true } {
  io.saveStatus(upsertSeq(io.statusText(), 9, "seq 9 waiting"));
  return { waiting: true };
}
