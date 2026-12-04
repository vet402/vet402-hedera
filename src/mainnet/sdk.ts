import { AccountId, Client, PublicKey, Transaction } from "@hiero-ledger/sdk";
import { gate, type BootEnv } from "../boot/network.ts";
import { loadKeyFile } from "../live/testnet.ts";
import { MAINNET_PAYER, MainnetStopped, usdFromTinycents } from "./budget.ts";
import { buildMainnetTx, type MainnetSdk, type SdkCall } from "./tx.ts";

export function createLiveSdk(env: BootEnv, keyFile: (which: "A" | "B") => string): MainnetSdk {
  return {
    async estimateUsd(op) {
      try {
        assertMainnet(env);
        return await withClient(keyFile, async (client) => {
          const estimate = await transactionFor(op, keyFile).estimateFee().execute(client);
          return usdFromTinycents(BigInt(estimate.total.toString()));
        });
      } catch {
        return null;
      }
    },
    async execute(op) {
      assertMainnet(env);
      return withClient(keyFile, async (client) => {
        let transaction: Transaction = transactionFor(op, keyFile);
        if (op.kind === "associate_usdc" && op.signer === "B") {
          const frozen = await transaction.freezeWith(client);
          transaction = await frozen.sign(loadKeyFile(keyFile("B")));
        }
        const response = await transaction.execute(client);
        const transactionId = response.transactionId.toString();
        let accountId: string | undefined;
        let topicId: string | undefined;
        try {
          const receipt = await response.getReceipt(client);
          if (receipt.accountId) accountId = receipt.accountId.toString();
          if (receipt.topicId) topicId = receipt.topicId.toString();
        } catch {
          // Consensus may still have the transaction. The mirror result is recorded by the caller.
        }
        return { transactionId, accountId, topicId };
      });
    },
  };
}

function assertMainnet(env: BootEnv): void {
  if (gate(env) !== "mainnet") throw new MainnetStopped("allowlist");
}

function transactionFor(op: SdkCall, keyFile: (which: "A" | "B") => string): Transaction {
  switch (op.kind) {
    case "create_b":
      return buildMainnetTx({
        kind: "create_b",
        publicKey: PublicKey.fromStringECDSA(op.publicKeyHex),
        maxFeeTinybars: op.maxFeeTinybars,
      });
    case "associate_usdc":
      return buildMainnetTx({
        kind: "associate_usdc",
        accountId: op.accountId,
        maxFeeTinybars: op.maxFeeTinybars,
      });
    case "hcs_topic":
      return buildMainnetTx({
        kind: "hcs_topic",
        submitKey: loadKeyFile(keyFile("A")).publicKey,
        maxFeeTinybars: op.maxFeeTinybars,
      });
    case "hcs_message":
      return buildMainnetTx(op);
    case "verdict_buy":
      return buildMainnetTx(op);
  }
}

async function withClient<T>(
  keyFile: (which: "A" | "B") => string,
  run: (client: Client) => Promise<T>,
): Promise<T> {
  const client = Client.forMainnet({ scheduleNetworkUpdate: false });
  try {
    client.setOperator(AccountId.fromString(MAINNET_PAYER), loadKeyFile(keyFile("A")));
    return await run(client);
  } finally {
    client.close();
  }
}
