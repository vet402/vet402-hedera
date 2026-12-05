import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

// npm test points VET402_STATUS_PATH at a copy in the OS temp directory, so a test run leaves the repository unchanged.
export const STATUS_PATH = process.env.VET402_STATUS_PATH ?? "docs/agentic-markets-2026/night1-status.md";

const MAX_SPEND_TINYBARS = 5n * 100_000_000n;

export function readStatusFile(): string {
  try {
    return readFileSync(STATUS_PATH, "utf8");
  } catch (error) {
    if (isEnoent(error)) return "";
    throw error;
  }
}

export function writeStatusFile(text: string): void {
  mkdirSync(dirname(STATUS_PATH), { recursive: true });
  writeFileSync(STATUS_PATH, text.endsWith("\n") ? text : `${text}\n`);
}

export function seqLine(text: string, seq: number): string | null {
  const prefix = `seq ${seq} `;
  for (const row of text.split("\n")) {
    if (row.startsWith(prefix)) return row;
  }
  return null;
}

export function upsertSeq(text: string, seq: number, line: string): string {
  const prefix = `seq ${seq} `;
  const rows = text.split("\n").filter((row) => row.length > 0 && !row.startsWith(prefix));
  rows.push(line);
  return `${rows.join("\n")}\n`;
}

export function spentTinybars(text: string, which: "A" | "B"): bigint {
  const prefix = `spend ${which} `;
  let total = 0n;
  for (const row of text.split("\n")) {
    if (!row.startsWith(prefix)) continue;
    total += BigInt(row.slice(prefix.length));
  }
  return total;
}

export function addSpend(text: string, which: "A" | "B", tinybars: bigint): string {
  const rows = text.split("\n").filter((row) => row.length > 0);
  rows.push(`spend ${which} ${tinybars.toString()}`);
  return `${rows.join("\n")}\n`;
}

export function withinSpendCap(text: string, which: "A" | "B", nextTinybars: bigint): boolean {
  return spentTinybars(text, which) + nextTinybars <= MAX_SPEND_TINYBARS;
}

function isEnoent(error: unknown): boolean {
  return Boolean(error && typeof error === "object" && "code" in error && error.code === "ENOENT");
}
