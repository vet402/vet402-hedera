import { createECDH, createHash } from "node:crypto"
import { chmodSync, existsSync, statSync, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"
import { AccountCreateTransaction, AccountId, Client, Hbar, PrivateKey } from "@hiero-ledger/sdk"
import { AgentMode, HederaAgentAPI, ToolDiscovery } from "@hashgraph/hedera-agent-kit"
import { TRANSFER_HBAR_TOOL, coreAccountPlugin } from "@hashgraph/hedera-agent-kit/plugins"
import { gate } from "../src/boot/network.ts"
import { ACCOUNTS, loadKeyFile, loadTestnetPrivateKey } from "../src/live/testnet.ts"
import { VetDeliveryPolicy, type Payee, type PayeeVerdict } from "../src/policy/VetDeliveryPolicy.ts"

const TOPIC_ID = "0.0.11716583"
const MIRROR = "https://testnet.mirrornode.hedera.com"
const SELLER_URL = "http://127.0.0.1:56212/resource"
const SELLER_ACCOUNT = "0.0.11697054"
const AGENT_ACCOUNT = "0.0.11728467"
const AMOUNT_HBAR = 0.001
const CREDIT_TINYBAR = 100_000
const CREATE_MAX_FEE = 200_000_000n
const TRANSFER_MAX_FEE = 5_000_000n
const D_PATH = join(homedir(), ".vet402-hedera", "testnet_D.json")
const C_PATH = join(homedir(), ".vet402-hedera", "testnet_C.json")
const DOC_PATH = "docs/agentic-markets-2026/AGENTKIT_TESTNET.md"

type TopicRow = {
  sequence: number
  kind: string
  fixtureFalse: boolean
  to: string
  thirdParty: string
}

type MirrorTransfer = {
  account?: string
  amount?: number
}

type MirrorTx = {
  transaction_id?: string
  result?: string
  transfers?: MirrorTransfer[]
}

type ToolRaw = {
  status?: string
  error?: string
  transactionId?: string
}

type ToolEnvelope = {
  raw?: ToolRaw
  humanMessage?: string
}

type Binding = {
  sellerHash: string
}

const startedAt = new Date()

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function redact(value: unknown): string {
  return String(value)
    .replace(/0x[a-fA-F0-9]{64}/g, "0x[redacted]")
    .replace(/(?<![0-9A-Fa-f])[a-fA-F0-9]{64}(?![0-9A-Fa-f])/g, "[redacted]")
}

function refuse(message: string): never {
  process.stderr.write(`${redact(message)}\n`)
  process.exit(1)
}

function sha256(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex")
}

function assertTestnetKeyPath(path: string): void {
  if (path.toLowerCase().includes("mainnet")) refuse("refusing a mainnet key path")
}

function assertTestnetClient(client: Client): void {
  const ledger = client.ledgerId?.toString() ?? ""
  if (ledger !== "testnet") refuse(`refusing ledger ${ledger}`)
}

async function mirrorGet(path: string): Promise<unknown> {
  if (!path.startsWith("/api/v1/")) refuse("refusing a non-testnet mirror path")
  const url = `${MIRROR}${path}`
  if (!url.startsWith(`${MIRROR}/api/v1/`)) refuse("refusing a non-testnet mirror")
  const response = await fetch(url, { redirect: "error" })
  if (!response.ok) refuse(`mirror status ${response.status} for ${path}`)
  return response.json()
}

function mirrorTransactionId(transactionId: string): string {
  if (transactionId.includes("-") && !transactionId.includes("@")) return transactionId
  const at = transactionId.indexOf("@")
  const dot = transactionId.indexOf(".", at)
  if (at < 0 || dot < 0) refuse(`unexpected transaction id ${transactionId}`)
  const account = transactionId.slice(0, at)
  const seconds = transactionId.slice(at + 1, dot)
  const nanos = transactionId.slice(dot + 1).padStart(9, "0")
  return `${account}-${seconds}-${nanos}`
}

async function readTopic(): Promise<TopicRow[]> {
  const rows: TopicRow[] = []
  const seen = new Set<number>()
  let path = `/api/v1/topics/${TOPIC_ID}/messages?limit=100&order=asc`
  for (let page = 0; path.length > 0; page += 1) {
    if (page > 20) refuse("mirror page limit")
    const body = (await mirrorGet(path)) as {
      messages?: Array<{ sequence_number?: number; message?: string }>
      links?: { next?: string | null }
    }
    for (const message of body.messages ?? []) {
      if (!Number.isInteger(message.sequence_number)) refuse("mirror sequence missing")
      const sequence = message.sequence_number as number
      if (seen.has(sequence)) refuse(`duplicate sequence ${sequence}`)
      seen.add(sequence)
      rows.push(parseMessage(sequence, message.message ?? ""))
    }
    const next = body.links?.next
    if (next === null || next === undefined || next.length === 0) {
      path = ""
    } else if (next.startsWith(`/api/v1/topics/${TOPIC_ID}/messages`)) {
      path = next
    } else {
      refuse("refusing a non-testnet mirror page")
    }
  }
  return rows
}

function parseMessage(sequence: number, encoded: string): TopicRow {
  let parsed: unknown
  try {
    parsed = JSON.parse(Buffer.from(encoded, "base64").toString("utf8"))
  } catch {
    return { sequence, kind: "", fixtureFalse: false, to: "", thirdParty: "" }
  }
  if (typeof parsed !== "object" || parsed === null) {
    return { sequence, kind: "", fixtureFalse: false, to: "", thirdParty: "" }
  }
  const body = parsed as Record<string, unknown>
  return {
    sequence,
    kind: typeof body.kind === "string" ? body.kind : "",
    fixtureFalse: body.fixture === false,
    to: typeof body.to === "string" ? body.to : "",
    thirdParty: typeof body.third_party === "string" ? body.third_party : "",
  }
}

function bindSeller(rows: TopicRow[]): Binding {
  const purchase = rows.find((row) => row.sequence === 7)
  const verdict = rows.find((row) => row.sequence === 8)
  if (purchase === undefined || purchase.kind !== "purchase" || !purchase.fixtureFalse) {
    refuse("sequence 7 is not a fixture-false purchase")
  }
  if (verdict === undefined || verdict.kind !== "verdict" || !verdict.fixtureFalse || verdict.to !== "ALLOW") {
    refuse("sequence 8 is not a fixture-false ALLOW verdict")
  }
  const sellerHash = sha256(SELLER_URL)
  if (purchase.thirdParty !== sellerHash) refuse("sequence 7 third_party does not match the seller URL")
  return { sellerHash }
}

function verdictFor(binding: Binding, payee: Payee | string): PayeeVerdict {
  const accountId = typeof payee === "string" ? undefined : payee.accountId
  const url = typeof payee === "string" ? payee : payee.url
  if (accountId === SELLER_ACCOUNT) return "ALLOW"
  if (typeof url === "string" && sha256(url) === binding.sellerHash) return "ALLOW"
  return "UNPROVEN"
}

async function verifyNowNoPayment(payee: Payee | string): Promise<PayeeVerdict> {
  const label = typeof payee === "string" ? payee : payee.accountId ?? payee.url ?? "unknown"
  process.stdout.write(`verify-now returned UNPROVEN without a payment for ${label}\n`)
  return "UNPROVEN"
}

async function assertAccountKey(accountId: string, key: PrivateKey): Promise<void> {
  const derived = key.publicKey.toEvmAddress().toLowerCase().replace(/^0x/, "")
  const raw = key.publicKey.toStringRaw().toLowerCase().replace(/^0x/, "")
  for (let attempt = 0; attempt < 30; attempt += 1) {
    const response = await fetch(`${MIRROR}/api/v1/accounts/${accountId}`, { redirect: "error" })
    if (response.ok) {
      const body = (await response.json()) as { evm_address?: unknown; key?: { key?: unknown } }
      const evm = typeof body.evm_address === "string" ? body.evm_address.toLowerCase().replace(/^0x/, "") : ""
      const mirrorKey = typeof body.key?.key === "string" ? body.key.key.toLowerCase().replace(/^0x/, "") : ""
      if ((evm.length > 0 && evm === derived) || (raw.length > 0 && mirrorKey.includes(raw))) return
    }
    await sleep(1000)
  }
  refuse(`testnet key does not match ${accountId}`)
}

function writeKeyFile(key: PrivateKey): void {
  assertTestnetKeyPath(D_PATH)
  if (existsSync(D_PATH)) refuse("refusing to overwrite testnet_D.json")
  const raw = key.toStringRaw()
  const hex = raw.startsWith("0x") ? raw.slice(2) : raw
  let publicKey = key.publicKey.toStringRaw()
  try {
    const ecdh = createECDH("secp256k1")
    ecdh.setPrivateKey(Buffer.from(hex, "hex"))
    publicKey = ecdh.getPublicKey("hex", "uncompressed")
  } catch {
    publicKey = key.publicKey.toStringRaw()
  }
  const file = {
    schema_version: 1,
    success: true,
    data: [
      {
        address: `0x${key.publicKey.toEvmAddress()}`,
        public_key: publicKey,
        private_key: `0x${hex}`,
      },
    ],
    errors: [],
    warnings: [],
  }
  writeFileSync(D_PATH, JSON.stringify(file), { flag: "wx", mode: 0o600 })
  chmodSync(D_PATH, 0o600)
  const mode = statSync(D_PATH).mode & 0o777
  if (mode !== 0o600) refuse(`key file mode is ${mode.toString(8)}`)
}

function loadAgentKey(path: string): PrivateKey {
  assertTestnetKeyPath(path)
  if (!existsSync(path)) refuse("testnet key file is missing")
  const mode = statSync(path).mode & 0o777
  if (mode !== 0o600) refuse("testnet key file mode is not 600")
  return loadKeyFile(path)
}

async function accountIdForKey(key: PrivateKey): Promise<string | null> {
  const material = key.publicKey.toStringRaw()
  const body = (await mirrorGet(`/api/v1/accounts?account.publickey=${material}&limit=5`)) as {
    accounts?: Array<{ account?: string }>
  }
  const ids = (body.accounts ?? [])
    .map((row) => row.account)
    .filter((id): id is string => typeof id === "string")
  if (ids.length > 1) refuse("public key matched more than one testnet account")
  return ids[0] ?? null
}

async function findCreateTx(accountId: string): Promise<string | null> {
  const body = (await mirrorGet(`/api/v1/transactions?account.id=${ACCOUNTS.A}&limit=25&order=desc`)) as {
    transactions?: Array<{ transaction_id?: string; name?: string; result?: string; entity_id?: string | null }>
  }
  const row = (body.transactions ?? []).find(
    (tx) => tx.name === "CRYPTOCREATEACCOUNT" && tx.entity_id === accountId && tx.result === "SUCCESS",
  )
  return typeof row?.transaction_id === "string" ? row.transaction_id : null
}

async function ensureAccountD(): Promise<{ accountId: string; createdTx: string | null }> {
  const existingFile = existsSync(D_PATH)
  const key = existingFile ? loadAgentKey(D_PATH) : PrivateKey.generateECDSA()
  if (!existingFile) writeKeyFile(key)
  const loaded = loadAgentKey(D_PATH)
  if (!existingFile && loaded.toStringRaw() !== key.toStringRaw()) refuse("testnet_D.json did not load")
  const found = await accountIdForKey(loaded)
  if (found !== null) {
    await assertAccountKey(found, loaded)
    const createdTx = await findCreateTx(found)
    process.stdout.write(`read account D ${found}\n`)
    return { accountId: found, createdTx }
  }
  await assertAccountKey(ACCOUNTS.A, loadTestnetPrivateKey("A"))
  const operator = loadTestnetPrivateKey("A")
  const client = Client.forTestnet()
  try {
    assertTestnetClient(client)
    client.setOperator(AccountId.fromString(ACCOUNTS.A), operator)
    const response = await new AccountCreateTransaction()
      .setKey(loaded.publicKey)
      .setInitialBalance(Hbar.fromTinybars(0))
      .setMaxTransactionFee(Hbar.fromTinybars(CREATE_MAX_FEE.toString()))
      .execute(client)
    const receipt = await response.getReceipt(client)
    const status = receipt.status.toString()
    const transactionId = response.transactionId.toString()
    if (status !== "SUCCESS" || receipt.accountId === null) {
      refuse(`account create failed: ${status} ${transactionId}`)
    }
    const accountId = receipt.accountId.toString()
    await assertAccountKey(accountId, loaded)
    const createdTx = mirrorTransactionId(transactionId)
    process.stdout.write(`created account D ${accountId} tx ${createdTx}\n`)
    return { accountId, createdTx }
  } finally {
    client.close()
  }
}

async function recentTransactions(accountId: string): Promise<MirrorTx[]> {
  const body = (await mirrorGet(
    `/api/v1/transactions?account.id=${accountId}&limit=25&order=desc`,
  )) as { transactions?: MirrorTx[] }
  return body.transactions ?? []
}

function idsOf(rows: MirrorTx[]): string[] {
  return rows.map((row) => row.transaction_id ?? "").filter((id) => id.length > 0)
}

function credits(rows: MirrorTx[], accountId: string): number {
  let total = 0
  for (const row of rows) {
    for (const transfer of row.transfers ?? []) {
      if (transfer.account === accountId && typeof transfer.amount === "number" && transfer.amount > 0) {
        total += transfer.amount
      }
    }
  }
  return total
}

async function assertNoNewPayment(before: string[], accountD: string): Promise<string[]> {
  let after = idsOf(await recentTransactions(AGENT_ACCOUNT))
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const rows = await recentTransactions(AGENT_ACCOUNT)
    after = idsOf(rows)
    const novel = after.filter((id) => !before.includes(id))
    if (novel.length > 0 || credits(rows, accountD) > 0) {
      refuse(`a transaction to D appeared: ${novel.join(",")}`)
    }
    if (after.join(",") !== before.join(",")) refuse("account C transaction list changed")
    await sleep(1000)
  }
  return after
}

function evidence(output: string): { text: string; envelope: ToolEnvelope } {
  let parsed: ToolEnvelope
  try {
    parsed = JSON.parse(output) as ToolEnvelope
  } catch {
    refuse("tool output was not JSON")
  }
  const text = JSON.stringify(
    {
      status: parsed.raw?.status ?? null,
      transactionId: parsed.raw?.transactionId ?? null,
      error: parsed.raw?.error ?? null,
      humanMessage: parsed.humanMessage ?? null,
    },
    null,
    2,
  )
  return { text: redact(text), envelope: parsed }
}

async function runTransfer(api: HederaAgentAPI, accountId: string): Promise<{ text: string; envelope: ToolEnvelope }> {
  const output = await api.run(TRANSFER_HBAR_TOOL, {
    transfers: [{ accountId, amount: AMOUNT_HBAR }],
  })
  return evidence(output)
}

async function readPayment(transactionId: string): Promise<{ mirrorId: string; result: string; credit: number }> {
  const mirrorId = mirrorTransactionId(transactionId)
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const response = await fetch(`${MIRROR}/api/v1/transactions/${mirrorId}`, { redirect: "error" })
    if (response.status === 404) {
      await sleep(500)
      continue
    }
    if (!response.ok) refuse(`mirror status ${response.status} for /api/v1/transactions/${mirrorId}`)
    const body = (await response.json()) as { transactions?: MirrorTx[] }
    const rows = body.transactions ?? []
    const result = rows.find((row) => typeof row.result === "string" && row.result.length > 0)?.result
    const credit = credits(rows, SELLER_ACCOUNT)
    if (result !== undefined && credit > 0) return { mirrorId, result, credit }
    await sleep(500)
  }
  refuse(`mirror did not show the payment ${mirrorId}`)
}

function consensusStamp(transactionId: string): string {
  const mirrorId = mirrorTransactionId(transactionId)
  const seconds = Number(mirrorId.split("-")[1])
  if (!Number.isInteger(seconds)) refuse(`unexpected transaction id ${transactionId}`)
  return stamp(new Date(seconds * 1000))
}

function stamp(date: Date): string {
  const iso = date.toISOString()
  return `${iso.slice(0, 10)} ${iso.slice(11, 19)} UTC`
}

function renderDoc(input: {
  accountD: string
  createdTx: string | null
  blockText: string
  beforeIds: string[]
  afterIds: string[]
  transactionId: string
  mirrorId: string
  result: string
  credit: number
}): string {
  const created =
    input.createdTx === null
      ? `Account D is \`${input.accountD}\`. I read the existing account. The initial balance was 0 HBAR.`
      : `Account D is \`${input.accountD}\`. Account A \`${ACCOUNTS.A}\` paid the create fee in \`${input.createdTx}\`. The initial balance was 0 HBAR.`
  const lines = [
    "# Agent Kit on testnet",
    "",
    `I submitted the ALLOW transfer at ${consensusStamp(input.transactionId)}. I recorded the blocked call at ${stamp(startedAt)}. The lists below are from that blocked call.`,
    "",
    "I called `transfer_hbar_tool` through Hedera Agent Kit 4.2.0 `HederaAgentAPI`, with no LLM. The payer was account C `0.0.11728467`. `VetDeliveryPolicy` read topic `0.0.11716583`.",
    "",
    `On ${stamp(startedAt).slice(0, 10)} I read sequence 7 and sequence 8. Sequence 7 is a purchase whose fixture field is false. Its third_party is the sha256 of \`http://127.0.0.1:56212/resource\`. Sequence 8 is a verdict whose fixture field is false and whose to field is ALLOW. I tied account B \`0.0.11697054\` to that pair. An account that those records do not name is UNPROVEN.`,
    "",
    created,
    "",
    "## (a) Stopped payment to D",
    "",
    "D has no x402 seller. verify-now returned UNPROVEN and did not send a payment.",
    "",
    "Tool result:",
    "",
    "```",
    input.blockText,
    "```",
    "",
    `I listed account C transactions on the testnet mirror before the call (${input.beforeIds.length} ids) and again after it (${input.afterIds.length} ids). The ids matched. No transaction to D was created.`,
    "",
    "Before:",
    "",
    ...input.beforeIds.map((id) => `- ${id}`),
    "",
    "After:",
    "",
    ...input.afterIds.map((id) => `- ${id}`),
    "",
    "## (b) Payment to B",
    "",
    `I submitted \`${input.transactionId}\` at ${consensusStamp(input.transactionId)}. I read \`https://testnet.mirrornode.hedera.com/api/v1/transactions/${input.mirrorId}\`. The mirror result was ${input.result}. Account B received +${input.credit} tinybar.`,
    "",
    `HashScan: https://hashscan.io/testnet/transaction/${input.mirrorId}`,
    "",
    "## HCS sequences",
    "",
    `I used sequence 7 and sequence 8 on ${stamp(startedAt).slice(0, 10)}.`,
    "",
    "## Command",
    "",
    "`HEDERA_NETWORK=testnet node scripts/agentkit-testnet.ts`",
    "",
  ]
  return lines.join("\n")
}

async function main(): Promise<void> {
  if (process.env.HEDERA_NETWORK !== "testnet") refuse("refusing to start")
  gate({ HEDERA_NETWORK: "testnet" })
  if (!MIRROR.startsWith("https://testnet.mirrornode.hedera.com")) refuse("refusing a non-testnet mirror")

  const binding = bindSeller(await readTopic())
  const accountD = await ensureAccountD()
  const beforeRows = await recentTransactions(AGENT_ACCOUNT)
  const beforeIds = idsOf(beforeRows)
  if (credits(beforeRows, accountD.accountId) > 0) {
    refuse("account C already has a transfer to D")
  }

  const keyC = loadAgentKey(C_PATH)
  await assertAccountKey(AGENT_ACCOUNT, keyC)
  const client = Client.forTestnet()
  try {
    assertTestnetClient(client)
    client.setOperator(AccountId.fromString(AGENT_ACCOUNT), keyC)
    client.setDefaultMaxTransactionFee(Hbar.fromTinybars(TRANSFER_MAX_FEE.toString()))
    const context = {
      accountId: AGENT_ACCOUNT,
      mode: AgentMode.AUTONOMOUS,
      hooks: [
        new VetDeliveryPolicy({
          readVerdict: (payee) => verdictFor(binding, payee),
          verifyNow: verifyNowNoPayment,
          withinCaps: () => true,
        }),
      ],
    }
    const configuration = {
      plugins: [coreAccountPlugin],
      tools: [TRANSFER_HBAR_TOOL],
      context,
    }
    const tools = ToolDiscovery.createFromConfiguration(configuration).getAllTools(context, configuration)
    if (tools.length !== 1 || tools[0]?.method !== TRANSFER_HBAR_TOOL) refuse("transfer_hbar_tool was not loaded")
    const api = new HederaAgentAPI(client, context, tools)

    const blocked = await runTransfer(api, accountD.accountId)
    process.stdout.write(`blocked tool\n${blocked.text}\n`)
    if (blocked.envelope.raw?.status !== "ERROR") refuse("UNPROVEN transfer was not blocked")
    if (!blocked.text.includes("blocked by policy")) refuse("block result did not come from the policy")
    if (blocked.envelope.raw?.transactionId) refuse("blocked tool returned a transaction id")
    const afterIds = await assertNoNewPayment(beforeIds, accountD.accountId)

    const paid = await runTransfer(api, SELLER_ACCOUNT)
    const transactionId = paid.envelope.raw?.transactionId
    process.stdout.write(`allow tool\n${paid.text}\n`)
    if (paid.envelope.raw?.status !== "SUCCESS" || typeof transactionId !== "string" || transactionId.length === 0) {
      refuse("ALLOW transfer did not succeed")
    }
    const payment = await readPayment(transactionId)
    if (payment.result !== "SUCCESS") refuse(`mirror result ${payment.result}`)
    if (payment.credit !== CREDIT_TINYBAR) refuse(`B credit ${payment.credit}`)

    const doc = renderDoc({
      accountD: accountD.accountId,
      createdTx: accountD.createdTx,
      blockText: blocked.text,
      beforeIds,
      afterIds,
      transactionId,
      mirrorId: payment.mirrorId,
      result: payment.result,
      credit: payment.credit,
    })
    writeFileSync(DOC_PATH, doc)
    process.stdout.write(doc)
  } finally {
    client.close()
  }
}

main().catch((error: unknown) => {
  refuse(error instanceof Error ? error.message : "unknown")
})
