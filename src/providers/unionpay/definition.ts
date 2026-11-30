import type { ProviderDefinition } from "../../core/types.ts";

import { unionPayActions } from "./actions.ts";

const authorizationHelp =
  "All values come from the China UnionPay merchant portal (merchant.unionpay.com, 商户服务 > 开发与联调).";

export const provider: ProviderDefinition = {
  service: "unionpay",
  displayName: "China UnionPay",
  description:
    "Merchant-side read-only access to China UnionPay: settlement bill downloads and single-transaction queries for daily channel reconciliation. Read-only by design: this provider never initiates payments, refunds, or transfers.",
  categories: ["Finance"],
  authTypes: ["custom_credential"],
  auth: [
    {
      type: "custom_credential",
      label: "UnionPay Merchant (银联全渠道商户)",
      description: `Merchant credentials for the UnionPay open-platform bill and transaction APIs. Read-only: no payment, refund, or transfer action is exposed. ${authorizationHelp}`,
      fields: [
        {
          key: "merchantId",
          label: "Merchant ID (merId)",
          inputType: "text",
          required: true,
          secret: false,
          placeholder: "777290058110048",
          description: `The UnionPay merchant ID (商户号). ${authorizationHelp}`,
        },
        {
          key: "signCertPem",
          label: "Merchant Signing Certificate",
          inputType: "textarea",
          required: true,
          secret: true,
          placeholder: "-----BEGIN CERTIFICATE-----",
          description: `PKCS#12 signing certificate (签名证书) exported as PEM, with its private key, used to sign bill and query requests. ${authorizationHelp}`,
        },
        {
          key: "signCertPassword",
          label: "Signing Certificate Password",
          inputType: "password",
          required: false,
          secret: true,
          placeholder: "certificate password",
          description: `Password protecting the signing certificate (证书密码). Leave empty when the exported key is unencrypted. ${authorizationHelp}`,
        },
        {
          key: "verifyCertPem",
          label: "UnionPay Verification Certificate",
          inputType: "textarea",
          required: true,
          secret: false,
          placeholder: "-----BEGIN CERTIFICATE-----",
          description: `UnionPay platform verification certificate (验签证书), used to verify response signatures. ${authorizationHelp}`,
        },
      ],
    },
  ],
  homepageUrl: "https://cn.unionpay.com",
  actions: unionPayActions,
};
