import { spawnSync } from "node:child_process";
import { gate } from "../src/boot/network.ts";

try {
  gate({ HEDERA_NETWORK: process.env.HEDERA_NETWORK });
} catch {
  process.stderr.write("refusing to start\n");
  process.exit(1);
}

const child = spawnSync(process.execPath, ["--test", "test/**/*.test.ts"], {
  stdio: "inherit",
  env: process.env,
});

process.exit(child.status === 0 ? 0 : 1);
