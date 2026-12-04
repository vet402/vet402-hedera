export class BootRefused extends Error {
  constructor() {
    super("refusing to start");
    this.name = "BootRefused";
  }
}

export const MAINNET_APPROVED = "2026-12-03";
export const MAINNET_CAP_USD = "0.90";

export type BootEnv = {
  HEDERA_NETWORK?: string;
  VET402_MAINNET_APPROVED?: string;
  VET402_MAINNET_CAP_USD?: string;
};

export function gate(env: BootEnv): "testnet" | "mainnet" {
  if (env.HEDERA_NETWORK === "testnet") return "testnet";
  if (
    env.HEDERA_NETWORK === "mainnet" &&
    env.VET402_MAINNET_APPROVED === MAINNET_APPROVED &&
    env.VET402_MAINNET_CAP_USD === MAINNET_CAP_USD
  ) {
    return "mainnet";
  }
  throw new BootRefused();
}

export function startProcess(
  env: BootEnv,
  effects: {
    createClient: () => void;
    openKeyFile: () => void;
  },
): "continued" {
  gate(env);
  effects.createClient();
  return "continued";
}
