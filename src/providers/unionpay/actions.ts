import type { ActionDefinition } from "../../core/types.ts";

import { s } from "../../core/json-schema.ts";
import { defineProviderAction } from "../../core/provider-definition.ts";

const service = "unionpay";

const settleDate = s.string("Settlement date (清算日期) in yyyyMMdd, the day the channel settles the transactions.", {
  pattern: "^[0-9]{8}$",
});

const merchantId = s.string("UnionPay merchant ID (merId).", { minLength: 1 });

const transactionRow = s.looseObject("One row of the UnionPay settlement bill.");

export const unionPayActions: ActionDefinition[] = [
  defineProviderAction(service, {
    name: "download_settlement_bill",
    operationType: "read",
    description:
      "Download the settlement bill (对账文件) for one merchant on one settlement date. Returns the decoded bill rows; the raw file is not written anywhere.",
    requiredScopes: [],
    inputSchema: s.object(
      "Input for the UnionPay settlement bill download.",
      { merchantId, settleDate },
      { optional: ["merchantId"] },
    ),
    outputSchema: s.object("Decoded settlement bill rows.", {
      rows: s.array("Bill rows, one per settled transaction.", transactionRow),
      settleDate: s.string("The settlement date the bill covers."),
      declaredTotal: s.integer("Row count stated by the channel, when present."),
      truncated: s.boolean("Whether the returned rows are fewer than declaredTotal."),
    }),
  }),
  defineProviderAction(service, {
    name: "query_transaction",
    operationType: "read",
    description: "Query one settled transaction by the merchant's own order number (orderId) or UnionPay query ID.",
    requiredScopes: [],
    inputSchema: s.object(
      "Input for the single-transaction query.",
      {
        merchantId,
        orderId: s.string("The merchant's own order number (商户订单号 orderId).", { minLength: 1 }),
        queryId: s.string("The UnionPay transaction query ID (银联交易查询流水号 queryId)."),
        transactionDate: s.string("Transaction date (交易日期) in yyyyMMdd, when known.", {
          pattern: "^[0-9]{8}$",
        }),
      },
      { optional: ["merchantId", "queryId", "transactionDate"] },
    ),
    outputSchema: s.object("The normalized transaction state.", {
      orderId: s.string("The merchant order number."),
      queryId: s.nullable(s.string("UnionPay transaction query ID when returned.")),
      status: s.nullable(s.string("The response code (respCode) from UnionPay.")),
      amount: s.nullable(s.string("Transaction amount in fen, exactly as returned.")),
      currency: s.nullable(s.string("Transaction currency.")),
      transactionDate: s.nullable(s.string("Transaction date in yyyyMMdd.")),
      raw: s.looseObject("The upstream response fields, unmodified."),
    }),
  }),
];
