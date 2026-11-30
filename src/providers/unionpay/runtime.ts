import type {
  CredentialValidators,
  ExecutionContext,
  ProviderExecutors,
  ProviderProxyExecutor,
} from "../../core/types.ts";
import type { ProviderActionHandlers } from "../provider-runtime.ts";
import type { KeyObject } from "node:crypto";

import { createPrivateKey, createPublicKey, createSign, createVerify, X509Certificate } from "node:crypto";
import { optionalRecord, optionalString, requiredString } from "../../core/cast.ts";
import {
  defineProviderExecutors,
  defineProviderProxy,
  ProviderRequestError,
  providerInputError,
  providerUserAgent,
} from "../provider-runtime.ts";

const service = "unionpay";
/** The UnionPay open-platform front-end gateway; a hardcoded literal on purpose (ADR 0002). */
const gatewayUrl = "https://gateway.95516.com/gateway/api/frontTransReq.do";
const signatureMethod = "01"; // RSA (SHA-256 with RSA, PKCS#1 v1.5) per UnionPay 全渠道 spec
const version = "5.1.0";
const encoding = "UTF-8";

export interface UnionPayCredential {
  merchantId: string;
  signCertPem: string;
  signCertPassword: string;
  verifyCertPem: string;
}

export interface UnionPayContext {
  credential: UnionPayCredential;
  merchantId: string;
  fetcher: typeof fetch;
  signal?: AbortSignal;
}

export function readUnionPayCredential(values: Record<string, string>): UnionPayCredential {
  const merchantId = requiredString(values.merchantId, "merchantId", providerInputError);
  const signCertPem = requiredString(values.signCertPem, "signCertPem", providerInputError);
  // An unencrypted PKCS#8 export has no password; empty is a valid value here.
  const signCertPassword = optionalString(values.signCertPassword) ?? "";
  const verifyCertPem = requiredString(values.verifyCertPem, "verifyCertPem", providerInputError);
  if (!signCertPem.includes("PRIVATE KEY")) {
    throw providerInputError(
      "signCertPem must be an unencrypted PKCS#8 private key in PEM format (exported from the .pfx)",
    );
  }
  assertSigningKey(signCertPem, signCertPassword);
  assertVerifyKey(verifyCertPem);
  return { merchantId, signCertPem, signCertPassword, verifyCertPem };
}

function assertSigningKey(pem: string, password: string): void {
  try {
    signingKey(pem, password);
  } catch {
    throw providerInputError("signCertPem is not a readable signing key for signCertPassword");
  }
}

function assertVerifyKey(pem: string): void {
  try {
    verifyKey(pem);
  } catch {
    throw providerInputError("verifyCertPem is not a readable certificate or public key");
  }
}

function signingKey(pem: string, password: string): KeyObject {
  return createPrivateKey({ key: pem, passphrase: password });
}

function verifyKey(pem: string): KeyObject {
  if (pem.includes("BEGIN CERTIFICATE")) return new X509Certificate(pem).publicKey;
  return createPublicKey(pem);
}

/** Canonical string for signing: non-empty values sorted by key, joined `k=v&`. */
export function canonicalUnionPayString(params: Readonly<Record<string, string>>): string {
  return Object.keys(params)
    .filter((key) => key !== "signature" && params[key] !== "")
    .sort()
    .map((key) => `${key}=${params[key]}`)
    .join("&");
}

export function signUnionPayParams(
  params: Readonly<Record<string, string>>,
  signCertPem: string,
  signCertPassword: string,
): string {
  const signer = createSign("RSA-SHA256");
  signer.update(canonicalUnionPayString(params), "utf8");
  return signer.sign(signingKey(signCertPem, signCertPassword), "base64");
}

export function verifyUnionPayResponse(
  params: Readonly<Record<string, string>>,
  signature: string,
  verifyCertPem: string,
): boolean {
  const verifier = createVerify("RSA-SHA256");
  verifier.update(canonicalUnionPayString(params), "utf8");
  return verifier.verify(verifyKey(verifyCertPem), signature, "base64");
}

function buildSignedParams(
  input: Record<string, string>,
  credential: UnionPayCredential,
  txnType: string,
  txnSubType: string,
): Record<string, string> {
  const params: Record<string, string> = {
    version,
    encoding,
    txnType,
    txnSubType,
    bizType: "000000",
    signMethod: signatureMethod,
    merId: credential.merchantId,
    ...input,
  };
  params.signature = signUnionPayParams(params, credential.signCertPem, credential.signCertPassword);
  return params;
}

async function postGateway(context: UnionPayContext, params: Record<string, string>): Promise<Record<string, string>> {
  const body = new URLSearchParams(params).toString();
  let response: Response;
  try {
    response = await context.fetcher(gatewayUrl, {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded;charset=UTF-8",
        "user-agent": providerUserAgent,
      },
      body,
      signal: context.signal,
    });
  } catch (error) {
    throw new ProviderRequestError(
      502,
      error instanceof Error ? `UnionPay request failed: ${error.message}` : "UnionPay request failed",
    );
  }
  const text = await response.text();
  if (!response.ok) {
    throw new ProviderRequestError(
      response.status === 429 ? 429 : response.status >= 500 ? 502 : response.status,
      text.trim().slice(0, 500) || `UnionPay request failed with HTTP ${response.status}`,
    );
  }
  return parseFormResponse(text);
}

/** UnionPay answers `k=v&k=v` (encoded); a JSON answer is also accepted when the gateway is behind a proxy. */
export function parseFormResponse(text: string): Record<string, string> {
  const trimmed = text.trim();
  if (!trimmed) throw new ProviderRequestError(502, "UnionPay returned an empty response");
  if (trimmed.startsWith("{")) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      throw new ProviderRequestError(502, "UnionPay returned malformed JSON");
    }
    const record = optionalRecord(parsed);
    if (!record) throw new ProviderRequestError(502, "UnionPay returned a non-object JSON payload");
    return Object.fromEntries(
      Object.entries(record).map(([key, value]) => [key, typeof value === "string" ? value : String(value ?? "")]),
    );
  }
  return Object.fromEntries(new URLSearchParams(trimmed).entries());
}

function assertResponseOk(response: Record<string, string>): void {
  const code = optionalString(response.respCode) ?? "";
  if (code === "00") return;
  const message = optionalString(response.respMsg) ?? `UnionPay returned respCode=${code || "(missing)"}`;
  // 03/04/05 are channel-side state problems, not our request being malformed.
  if (code === "03" || code === "04" || code === "05") throw new ProviderRequestError(502, message);
  throw new ProviderRequestError(400, message);
}

/** Parse a settlement bill payload; CSV only. Zip archives are refused honestly. */
export function parseBillRows(payload: string): Array<Record<string, string>> {
  const text = payload.trim();
  if (!text) return [];
  if (text.startsWith("PK")) {
    throw new ProviderRequestError(
      501,
      "UnionPay returned a zipped settlement file; this provider only decodes the CSV form. Ask UnionPay for the CSV settlement file.",
    );
  }
  const [headerLine, ...bodyLines] = text.split(/\r?\n/).filter((line) => line.trim() !== "");
  if (!headerLine) return [];
  const headers = splitCsvLine(headerLine);
  return bodyLines.map((line) => {
    const cells = splitCsvLine(line);
    return Object.fromEntries(headers.map((name, index) => [name, cells[index] ?? ""]));
  });
}

function splitCsvLine(line: string): string[] {
  const out: string[] = [];
  let current = "";
  let quoted = false;
  for (const char of line) {
    if (char === '"') {
      quoted = !quoted;
      continue;
    }
    if (char === "," && !quoted) {
      out.push(current.trim());
      current = "";
      continue;
    }
    current += char;
  }
  out.push(current.trim());
  return out;
}

const handlers: ProviderActionHandlers<
  "unionpay",
  (input: Record<string, unknown>, context: UnionPayContext) => Promise<unknown>
> = {
  async download_settlement_bill(input, context: UnionPayContext) {
    const settleDate = requiredString(input.settleDate, "settleDate", providerInputError);
    const merchantId = optionalString(input.merchantId) ?? context.merchantId;
    const params = buildSignedParams(
      { merId: merchantId, settleDate, fileType: "csv" },
      context.credential,
      "76",
      "01",
    );
    const response = await postGateway(context, params);
    assertResponseOk(response);
    const payload = optionalString(response.fileContent);
    if (payload === undefined) {
      throw new ProviderRequestError(502, "UnionPay settlement response carried no fileContent");
    }
    const rows = parseBillRows(Buffer.from(payload, "base64").toString("utf8"));
    const declared = Number.parseInt(optionalString(response.totalCount) ?? "", 10);
    return {
      rows,
      settleDate,
      declaredTotal: Number.isFinite(declared) ? declared : rows.length,
      truncated: Number.isFinite(declared) ? rows.length < declared : false,
    };
  },
  async query_transaction(input, context: UnionPayContext) {
    const orderId = requiredString(input.orderId, "orderId", providerInputError);
    const merchantId = optionalString(input.merchantId) ?? context.merchantId;
    const params: Record<string, string> = { merId: merchantId, orderId };
    const queryId = optionalString(input.queryId);
    const transactionDate = optionalString(input.transactionDate);
    if (queryId) params.queryId = queryId;
    if (transactionDate) params.txnTime = transactionDate;
    const response = await postGateway(context, buildSignedParams(params, context.credential, "00", "00"));
    assertResponseOk(response);
    return {
      orderId: optionalString(response.orderId) ?? orderId,
      queryId: optionalString(response.queryId) ?? null,
      status: optionalString(response.respCode) ?? null,
      amount: optionalString(response.txnAmt) ?? null,
      currency: optionalString(response.currencyCode) ?? null,
      transactionDate: optionalString(response.txnTime)?.slice(0, 8) ?? null,
      raw: response,
    };
  },
};

export const executors: ProviderExecutors = defineProviderExecutors<UnionPayContext>({
  service,
  handlers,
  skipDnsValidation: true,
  async createContext(context: ExecutionContext, fetcher: typeof fetch): Promise<UnionPayContext> {
    const credential = await context.getCredential(service);
    if (!credential || credential.authType !== "custom_credential") {
      throw new ProviderRequestError(401, "Connect China UnionPay with merchant credentials first.");
    }
    const parsed = readUnionPayCredential(credential.values as Record<string, string>);
    return { credential: parsed, merchantId: parsed.merchantId, fetcher, signal: context.signal };
  },
});

export const proxy: ProviderProxyExecutor = defineProviderProxy({
  service,
  baseUrl: gatewayUrl,
  auth: { type: "none" },
  skipDnsValidation: true,
});

export const credentialValidators: CredentialValidators = {
  async customCredential(input) {
    const value = readUnionPayCredential(input.values as Record<string, string>);
    return {
      profile: {
        accountId: value.merchantId,
        displayName: `UnionPay ${value.merchantId}`,
      },
      grantedScopes: [],
      metadata: { merchantId: value.merchantId, validationMode: "local_certificate_parse" },
    };
  },
};

// Keep the gateway literal reachable for tests without exporting a second copy.
export const unionPayGatewayUrl: string = gatewayUrl;
