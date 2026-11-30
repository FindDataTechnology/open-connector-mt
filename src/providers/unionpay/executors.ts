import type { ProviderProxyExecutor } from "../../core/types.ts";

import { defineProviderProxy } from "../provider-runtime.ts";

export { credentialValidators, executors } from "./runtime.ts";

export const proxy: ProviderProxyExecutor = defineProviderProxy({
  service: "unionpay",
  // The gateway is a code literal (ADR 0002); the credential never chooses it.
  baseUrl: "https://gateway.95516.com",
  auth: { type: "none" },
  skipDnsValidation: true,
});
