import type {
  CredentialValidators,
  ExecutionContext,
  ProviderExecutors,
  ProviderProxyExecutor,
} from "../../core/types.ts";
import type { ProviderActionHandlers } from "../provider-runtime.ts";

import { compactObject, optionalInteger, optionalRecord, optionalString, requiredString } from "../../core/cast.ts";
import { assertPublicHttpUrl, isPrivateNetworkAccessAllowed } from "../../core/request.ts";
import {
  createProviderFetch,
  defineProviderExecutors,
  defineProviderProxy,
  ProviderRequestError,
  providerUserAgent,
  requireApiKeyCredential,
} from "../provider-runtime.ts";

const service = "openboxes";

export interface OpenBoxesContext {
  baseUrl: string;
  apiKey: string;
  apiSecret: string;
  fetcher: typeof fetch;
  signal?: AbortSignal;
}

/** The API endpoint is fixed relative to the instance base URL (ADR 0002: never from the credential). */
const apiPrefix = "/openboxes/api";

/** OpenBoxes authenticates with HTTP Basic (username:password); `apiKey` is the username. */
function basicAuth(username: string, password: string): string {
  return `Basic ${Buffer.from(`${username}:${password}`, "utf8").toString("base64")}`;
}

async function requestOpenBoxes(context: OpenBoxesContext, path: string): Promise<unknown> {
  let response: Response;
  try {
    response = await context.fetcher(`${context.baseUrl}${apiPrefix}${path}`, {
      method: "GET",
      headers: {
        accept: "application/json",
        authorization: basicAuth(context.apiKey, context.apiSecret),
        "user-agent": providerUserAgent,
      },
      signal: context.signal,
    });
  } catch (error) {
    throw new ProviderRequestError(
      502,
      error instanceof Error ? `OpenBoxes request failed: ${error.message}` : "OpenBoxes request failed",
    );
  }
  const text = await response.text();
  if (!response.ok) {
    const message = text.trim().slice(0, 500) || `OpenBoxes request failed with HTTP ${response.status}`;
    if (response.status === 401 || response.status === 403) {
      throw new ProviderRequestError(401, message);
    }
    if (response.status === 429) throw new ProviderRequestError(429, message);
    throw new ProviderRequestError(response.status >= 500 ? 502 : response.status, message);
  }
  if (!text.trim()) return {};
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new ProviderRequestError(502, "OpenBoxes returned malformed JSON");
  }
}

function readRows(payload: unknown, label: string): Array<Record<string, unknown>> {
  const body = optionalRecord(payload);
  if (!body) throw new ProviderRequestError(502, `${label} did not return a JSON object`);
  // OpenBoxes wraps list answers under `data`.
  const data = body.data;
  if (!Array.isArray(data)) throw new ProviderRequestError(502, `${label} did not return a data array`);
  return data.map((item) => {
    const record = optionalRecord(item);
    if (!record) throw new ProviderRequestError(502, `${label} contained a non-object row`);
    return record;
  });
}

const handlers: ProviderActionHandlers<
  "openboxes",
  (input: Record<string, unknown>, context: OpenBoxesContext) => Promise<unknown>
> = {
  async list_locations(_input, context: OpenBoxesContext) {
    const payload = await requestOpenBoxes(context, "/locations");
    return { locations: readRows(payload, "OpenBoxes list_locations") };
  },
  async list_stock_on_hand(input, context: OpenBoxesContext) {
    const query = new URLSearchParams(
      compactObject({
        location: optionalString(input.locationId),
        productCode: optionalString(input.productCode),
        max: optionalInteger(input.max)?.toString(),
      }) as Record<string, string>,
    ).toString();
    const payload = await requestOpenBoxes(context, `/stockOnHand${query ? `?${query}` : ""}`);
    const body = optionalRecord(payload) ?? {};
    const rows = readRows(payload, "OpenBoxes list_stock_on_hand");
    const page = optionalInteger(body.page);
    const totalPages = optionalInteger(body.totalPages);
    return {
      rows,
      page: page ?? 1,
      totalPages: totalPages ?? page ?? 1,
      truncated: totalPages !== undefined && page !== undefined && page < totalPages,
    };
  },
};

export const executors: ProviderExecutors = defineProviderExecutors<OpenBoxesContext>({
  service,
  handlers,
  allowPrivateNetwork: isPrivateNetworkAccessAllowed,
  async createContext(context: ExecutionContext, fetcher: typeof fetch): Promise<OpenBoxesContext> {
    const credential = await requireApiKeyCredential(context, service);
    return {
      baseUrl: normalizeBaseUrl(
        optionalString(credential.values.baseUrl) ?? optionalString(credential.metadata.baseUrl),
      ),
      apiKey: credential.apiKey,
      apiSecret: readRequiredString(credential.values.apiSecret, "apiSecret"),
      fetcher,
      signal: context.signal,
    };
  },
});

export const proxy: ProviderProxyExecutor = defineProviderProxy({
  service,
  baseUrl: async (context) => {
    const credential = await requireApiKeyCredential(context, service);
    return normalizeBaseUrl(optionalString(credential.values.baseUrl) ?? optionalString(credential.metadata.baseUrl));
  },
  auth: { type: "none" },
  allowPrivateNetwork: isPrivateNetworkAccessAllowed,
  async customizeRequest({ context, headers }) {
    const credential = await requireApiKeyCredential(context, service);
    headers.set(
      "authorization",
      basicAuth(credential.apiKey, readRequiredString(credential.values.apiSecret, "apiSecret")),
    );
  },
});

export const credentialValidators: CredentialValidators = {
  async apiKey(input, { fetcher, signal }) {
    const guardedFetcher = createProviderFetch({ fetch: fetcher, allowPrivateNetwork: isPrivateNetworkAccessAllowed });
    const baseUrl = normalizeBaseUrl(input.values.baseUrl);
    const context: OpenBoxesContext = {
      baseUrl,
      apiKey: input.apiKey,
      apiSecret: readRequiredString(input.values.apiSecret, "apiSecret"),
      fetcher: guardedFetcher,
      signal,
    };
    const payload = await requestOpenBoxes(context, "/locations");
    const count = readRows(payload, "OpenBoxes validation").length;
    return {
      profile: { accountId: baseUrl, displayName: `OpenBoxes ${new URL(baseUrl).host}` },
      grantedScopes: [],
      metadata: { baseUrl, validationEndpoint: `${apiPrefix}/locations`, visibleLocations: String(count) },
    };
  },
};

/** Proxy target resolver: the instance the connection points at (never the gateway). */
export async function readOpenBoxesProxyBaseUrl(context: ExecutionContext): Promise<string> {
  const credential = await requireApiKeyCredential(context, service);
  return normalizeBaseUrl(optionalString(credential.values.baseUrl) ?? optionalString(credential.metadata.baseUrl));
}

function normalizeBaseUrl(value: unknown): string {
  const raw = optionalString(value);
  if (!raw) throw new ProviderRequestError(400, "baseUrl is required");
  const allowPrivateNetwork = isPrivateNetworkAccessAllowed();
  const url = assertPublicHttpUrl(raw, {
    fieldName: "baseUrl",
    allowPrivateNetwork,
    createError: (message) => new ProviderRequestError(400, message),
  });
  if (url.protocol !== "https:" && !allowPrivateNetwork) {
    throw new ProviderRequestError(
      400,
      "baseUrl must use HTTPS (set OOMOL_CONNECT_ALLOW_PRIVATE_NETWORK for a LAN http instance)",
    );
  }
  if (url.username || url.password)
    throw new ProviderRequestError(400, "baseUrl must not include username or password");
  url.search = "";
  url.hash = "";
  url.pathname = url.pathname.replace(/\/+$/, "");
  return url.toString().replace(/\/+$/, "");
}

function readRequiredString(value: unknown, fieldName: string): string {
  const text = requiredString(value, fieldName, (message) => new ProviderRequestError(400, message));
  return text;
}
