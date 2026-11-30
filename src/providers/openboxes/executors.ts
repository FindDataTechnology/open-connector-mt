import type { ProviderProxyExecutor } from "../../core/types.ts";
import type { ProviderProxyDefinition } from "../provider-runtime.ts";

import { isPrivateNetworkAccessAllowed } from "../../core/request.ts";
import { defineProviderProxy } from "../provider-runtime.ts";
import { readOpenBoxesProxyBaseUrl } from "./runtime.ts";

export { credentialValidators, executors } from "./runtime.ts";

// The proxy target is the per-customer instance chosen by the credential, so the
// shared default does not fit; this proxy owns its egress options (private opt-in).
const definition: ProviderProxyDefinition = {
  service: "openboxes",
  baseUrl: readOpenBoxesProxyBaseUrl,
  auth: { type: "none" },
  allowPrivateNetwork: isPrivateNetworkAccessAllowed,
};

export const proxy: ProviderProxyExecutor = defineProviderProxy(definition);
