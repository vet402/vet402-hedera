import { spawnSync } from "node:child_process";
import { copyFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gate } from "../src/boot/network.ts";

try {
  gate({ HEDERA_NETWORK: process.env.HEDERA_NETWORK });
} catch {
  process.stderr.write("refusing to start\n");
  process.exit(1);
}

const statusCopy = join(mkdtempSync(join(tmpdir(), "vet402-status-")), "night1-status.md");
copyFileSync("docs/agentic-markets-2026/night1-status.md", statusCopy);

const child = spawnSync(process.execPath, ["--test", "test/**/*.test.ts"], {
  stdio: "inherit",
  env: { ...process.env, VET402_STATUS_PATH: statusCopy },
});

process.exit(child.status === 0 ? 0 : 1);
