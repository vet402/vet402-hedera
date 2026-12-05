const USD_MICROS = 1_000_000n;
const WEI = 10n ** 18n;

export const X402_UNIT_CAP = 500_000n;
export const SPEND_CAP_MICROS = 4_500_000n;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function integer(value: unknown): bigint | null {
  if (typeof value === "bigint" && value >= 0n) return value;
  if (typeof value === "number" && Number.isInteger(value) && value >= 0) return BigInt(value);
  if (typeof value === "string" && /^\d+$/.test(value)) return BigInt(value);
  return null;
}

export function gasUsdOf(quote: unknown): string | null {
  if (!isRecord(quote)) return null;
  for (const key of ["gasUseEstimateUSD", "gasFeeUSD"]) {
    const value = quote[key];
    if (typeof value === "number" && Number.isFinite(value) && value >= 0) return String(value);
    if (typeof value === "string" && /^\d+(\.\d+)?$/.test(value)) return value;
  }
  return null;
}

export function amountInWeiOf(quote: unknown): bigint | null {
  if (!isRecord(quote)) return null;
  const input = quote.input;
  if (isRecord(input)) {
    const parsed = integer(input.amount);
    if (parsed !== null) return parsed;
  }
  return integer(quote.amountIn);
}

export function decimalToMicrosCeil(value: string): bigint | null {
  if (!/^\d+(\.\d+)?$/.test(value)) return null;
  const [whole, frac = ""] = value.split(".");
  const head = (frac + "000000").slice(0, 6);
  const rest = frac.slice(6);
  let micros = BigInt(whole) * USD_MICROS + BigInt(head);
  if ([...rest].some((digit) => digit !== "0")) micros += 1n;
  return micros;
}

export function weiToUsdMicrosCeil(wei: bigint, ethUsd: string): bigint | null {
  const price = decimalToMicrosCeil(ethUsd);
  if (price === null) return null;
  return (wei * price + WEI - 1n) / WEI;
}

export function ethPriceFromQuote(quote: unknown): string | null {
  if (!isRecord(quote)) return null;
  for (const key of ["ethPriceUSD", "ethUsd"]) {
    const value = quote[key];
    if (typeof value === "number" && Number.isFinite(value) && value > 0) return String(value);
    if (typeof value === "string" && /^\d+(\.\d+)?$/.test(value)) return value;
  }
  return null;
}

export function ethUsdFromCoinbase(body: unknown): string | null {
  if (!isRecord(body) || !isRecord(body.data)) return null;
  if (body.data.currency !== undefined && body.data.currency !== "USD") return null;
  const amount = body.data.amount;
  if (typeof amount === "string" && /^\d+(\.\d+)?$/.test(amount)) return amount;
  return null;
}

export function gasMicrosOf(quote: unknown, ethUsd: string): bigint | null {
  const usd = gasUsdOf(quote);
  if (usd !== null) return decimalToMicrosCeil(usd);
  if (!isRecord(quote)) return null;
  const units = integer(quote.gasUseEstimate);
  const price = integer(quote.gasPrice) ?? integer(quote.gasPriceWei);
  if (units === null || price === null) return null;
  return weiToUsdMicrosCeil(units * price, ethUsd);
}

export function formatUsdMicros(micros: bigint): string {
  const negative = micros < 0n;
  const abs = negative ? -micros : micros;
  const whole = abs / USD_MICROS;
  const frac = (abs % USD_MICROS).toString().padStart(6, "0");
  return `${negative ? "-" : ""}${whole}.${frac}`;
}
