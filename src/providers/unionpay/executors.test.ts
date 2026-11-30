import { generateKeyPairSync } from "node:crypto";
import { describe, expect, it } from "vitest";
import { unionPayActions } from "./actions.ts";
import {
  canonicalUnionPayString,
  executors,
  parseBillRows,
  parseFormResponse,
  readUnionPayCredential,
  signUnionPayParams,
  verifyUnionPayResponse,
} from "./runtime.ts";

/** A real RSA keypair; the self-signed certificate stands in for the platform certificate. */
function keyPair(): { privateKeyPem: string; publicKeyPem: string } {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
    publicKeyEncoding: { type: "spki", format: "pem" },
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
  });
  return { privateKeyPem: privateKey, publicKeyPem: publicKey };
}

const keys = keyPair();

describe("unionpay provider surface", () => {
  it("declares exactly the two read-only actions it implements", () => {
    expect(unionPayActions.map((action) => action.name).sort()).toEqual([
      "download_settlement_bill",
      "query_transaction",
    ]);
    expect(unionPayActions.every((action) => action.operationType === "read")).toBe(true);
  });
});

describe("unionpay signing", () => {
  it("canonicalizes by key order and drops signature/empty values", () => {
    expect(canonicalUnionPayString({ signature: "x", b: "2", a: "1", empty: "" })).toBe("a=1&b=2");
  });

  it("produces a signature the verification key accepts, and rejects a tampered payload", () => {
    const params = { version: "5.1.0", merId: "777", orderId: "SO-1" };
    const signature = signUnionPayParams(params, keys.privateKeyPem, "");
    expect(verifyUnionPayResponse(params, signature, keys.publicKeyPem)).toBe(true);
    expect(verifyUnionPayResponse({ ...params, orderId: "SO-2" }, signature, keys.publicKeyPem)).toBe(false);
  });
});

describe("unionpay credential validation", () => {
  it("accepts a parseable keypair and keeps the merchant id as identifier", () => {
    const value = readUnionPayCredential({
      merchantId: "777290058110048",
      signCertPem: keys.privateKeyPem,
      signCertPassword: "",
      verifyCertPem: keys.publicKeyPem,
    });
    expect(value.merchantId).toBe("777290058110048");
  });

  it("rejects a non-key signing certificate instead of failing at first request", () => {
    expect(() =>
      readUnionPayCredential({
        merchantId: "777",
        signCertPem: "not a key",
        signCertPassword: "",
        verifyCertPem: keys.publicKeyPem,
      }),
    ).toThrow(/signCertPem/);
  });
});

describe("unionpay response parsing", () => {
  it("parses the form-encoded gateway answer", () => {
    expect(parseFormResponse("respCode=00&orderId=SO-1&txnAmt=100")).toEqual({
      respCode: "00",
      orderId: "SO-1",
      txnAmt: "100",
    });
  });

  it("refuses an empty answer instead of reporting an empty bill", () => {
    expect(() => parseFormResponse("   ")).toThrow(/empty/);
  });

  it("decodes a CSV bill with a header row", () => {
    const rows = parseBillRows("txnTime,orderId,txnAmt\n20261124,SO-1,100\n20261124,SO-2,250\n");
    expect(rows).toHaveLength(2);
    expect(rows[1]).toEqual({ txnTime: "20261124", orderId: "SO-2", txnAmt: "250" });
  });

  it("refuses the zipped form honestly instead of returning zero rows", () => {
    expect(() => parseBillRows("PK\u0003\u0004binary")).toThrow(/zipped/);
  });
});

describe("unionpay executors", () => {
  it("wires both handlers through the shared executor factory", () => {
    expect(Object.keys(executors).length).toBeGreaterThan(0);
  });

  it("names the gateway as a code literal, not a credential field", async () => {
    const { unionPayGatewayUrl } = await import("./runtime.ts");
    expect(unionPayGatewayUrl).toBe("https://gateway.95516.com/gateway/api/frontTransReq.do");
  });
});
