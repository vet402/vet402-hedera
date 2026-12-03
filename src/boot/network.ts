export class BootRefused extends Error {
  constructor() {
    super("refusing to start");
    this.name = "BootRefused";
  }
}

export function gate(env: { HEDERA_NETWORK?: string }): "testnet" {
  if (env.HEDERA_NETWORK !== "testnet") {
    throw new BootRefused();
  }
  return "testnet";
}

export function startProcess(
  env: { HEDERA_NETWORK?: string },
  effects: {
    createClient: () => void;
    openKeyFile: () => void;
  },
): "continued" {
  gate(env);
  effects.createClient();
  return "continued";
}
