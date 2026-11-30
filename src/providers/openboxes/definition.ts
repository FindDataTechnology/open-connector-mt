import type { ProviderDefinition } from "../../core/types.ts";

import { openBoxesActions } from "./actions.ts";

const authorizationHelp =
  "OpenBoxes is a self-hosted open-source WMS: create an API user in OpenBoxes (Configuration > Users) and use its credentials.";

export const provider: ProviderDefinition = {
  service: "openboxes",
  displayName: "OpenBoxes",
  description:
    "Open-source warehouse management system (WMS). Read-only access to locations and on-hand stock for the daily book-vs-physical reconciliation; the platform never writes to the customer WMS.",
  categories: ["Productivity", "Data"],
  authTypes: ["api_key"],
  auth: [
    {
      type: "api_key",
      label: "OpenBoxes API user",
      description: `Session-based credentials for a self-hosted OpenBoxes instance. Read-only: no movement, adjustment or transfer action is exposed. ${authorizationHelp}`,
      placeholder: "api_key",
      extraFields: [
        {
          key: "baseUrl",
          label: "Instance URL",
          inputType: "text",
          required: true,
          secret: false,
          placeholder: "https://openboxes.example.com",
          description:
            "Base URL of your OpenBoxes instance, without /openboxes. HTTPS is required unless the runtime allows private networks. A self-hosted instance on a LAN needs OOMOL_CONNECT_ALLOW_PRIVATE_NETWORK.",
        },
        {
          key: "apiSecret",
          label: "Password",
          inputType: "password",
          required: true,
          secret: true,
          placeholder: "password",
          description: `Password of the OpenBoxes API user paired with the API key (username). ${authorizationHelp}`,
        },
      ],
    },
  ],
  homepageUrl: "https://www.openboxes.com",
  actions: openBoxesActions,
};
