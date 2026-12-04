import {
  AccountCreateTransaction,
  Hbar,
  PublicKey,
  TokenAssociateTransaction,
  TopicCreateTransaction,
  TopicMessageSubmitTransaction,
  TransferTransaction,
} from "@hiero-ledger/sdk";
import { MAINNET_PAYER } from "./budget.ts";

export const USDC_TOKEN_ID = "0.0.456858";
export const MAINNET_TOPIC_MEMO = "vet402 x402 purchase receipts v1 mainnet";
const VERDICT_TINYBARS = "50000000";

export type BuildOp =
  | { kind: "create_b"; publicKey: PublicKey; maxFeeTinybars: string }
  | { kind: "associate_usdc"; accountId: string; maxFeeTinybars: string }
  | { kind: "hcs_topic"; submitKey: PublicKey; maxFeeTinybars: string }
  | { kind: "hcs_message"; topicId: string; text: string; maxFeeTinybars: string }
  | { kind: "verdict_buy"; toAccount: string; maxFeeTinybars: string };

export type SdkCall =
  | { kind: "create_b"; publicKeyHex: string; maxFeeTinybars: string }
  | { kind: "associate_usdc"; accountId: string; signer?: "B"; maxFeeTinybars: string }
  | { kind: "hcs_topic"; maxFeeTinybars: string }
  | { kind: "hcs_message"; topicId: string; text: string; maxFeeTinybars: string }
  | { kind: "verdict_buy"; toAccount: string; maxFeeTinybars: string };

export type TxResult = {
  transactionId: string;
  accountId?: string;
  topicId?: string;
};

export type MainnetSdk = {
  estimateUsd: (op: SdkCall) => Promise<string | null>;
  execute: (op: SdkCall) => Promise<TxResult>;
};

export function buildMainnetTx(op: { kind: "create_b"; publicKey: PublicKey; maxFeeTinybars: string }): AccountCreateTransaction;
export function buildMainnetTx(op: { kind: "associate_usdc"; accountId: string; maxFeeTinybars: string }): TokenAssociateTransaction;
export function buildMainnetTx(op: { kind: "hcs_topic"; submitKey: PublicKey; maxFeeTinybars: string }): TopicCreateTransaction;
export function buildMainnetTx(op: { kind: "hcs_message"; topicId: string; text: string; maxFeeTinybars: string }): TopicMessageSubmitTransaction;
export function buildMainnetTx(op: { kind: "verdict_buy"; toAccount: string; maxFeeTinybars: string }): TransferTransaction;
export function buildMainnetTx(op: BuildOp): AccountCreateTransaction | TokenAssociateTransaction | TopicCreateTransaction | TopicMessageSubmitTransaction | TransferTransaction {
  const maxFee = Hbar.fromTinybars(op.maxFeeTinybars);
  switch (op.kind) {
    case "create_b":
      return new AccountCreateTransaction()
        .setKey(op.publicKey)
        .setInitialBalance(Hbar.fromTinybars(0))
        .setMaxTransactionFee(maxFee);
    case "associate_usdc":
      return new TokenAssociateTransaction()
        .setAccountId(op.accountId)
        .setTokenIds([USDC_TOKEN_ID])
        .setMaxTransactionFee(maxFee);
    case "hcs_topic":
      return new TopicCreateTransaction()
        .setTopicMemo(MAINNET_TOPIC_MEMO)
        .setSubmitKey(op.submitKey)
        .setMaxTransactionFee(maxFee);
    case "hcs_message":
      return new TopicMessageSubmitTransaction()
        .setTopicId(op.topicId)
        .setMessage(new TextEncoder().encode(op.text))
        .setMaxTransactionFee(maxFee);
    case "verdict_buy": {
      const amount = Hbar.fromTinybars(VERDICT_TINYBARS);
      return new TransferTransaction()
        .addHbarTransfer(MAINNET_PAYER, amount.negated())
        .addHbarTransfer(op.toAccount, amount)
        .setMaxTransactionFee(maxFee);
    }
  }
}
