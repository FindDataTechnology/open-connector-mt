import type { ActionDefinition } from "../../core/types.ts";

import { s } from "../../core/json-schema.ts";
import { defineProviderAction } from "../../core/provider-definition.ts";

const service = "openboxes";

const stockRow = s.looseObject("One OpenBoxes stock row.");

export const openBoxesActions: ActionDefinition[] = [
  defineProviderAction(service, {
    name: "list_locations",
    operationType: "read",
    description: "List the warehouses/locations configured in OpenBoxes, so the reconciler can map them to ERP stores.",
    requiredScopes: [],
    inputSchema: s.object("No input is required to list locations.", {}, { optional: [] }),
    outputSchema: s.object("OpenBoxes locations.", {
      locations: s.array("Locations returned by OpenBoxes.", s.looseObject("One OpenBoxes location.")),
    }),
  }),
  defineProviderAction(service, {
    name: "list_stock_on_hand",
    operationType: "read",
    description:
      "List on-hand stock (quantity by product and location). This is the only inventory surface used by the daily reconciliation.",
    requiredScopes: [],
    inputSchema: s.object(
      "Optional filters for the on-hand stock listing.",
      {
        locationId: s.string("Restrict to one location ID."),
        productCode: s.string("Restrict to one product code."),
        max: s.integer("Maximum rows to return per page.", { minimum: 1, maximum: 1000 }),
      },
      { optional: ["locationId", "productCode", "max"] },
    ),
    outputSchema: s.object("On-hand stock rows.", {
      rows: s.array("Stock rows: product code, location, quantity, unit.", stockRow),
      page: s.integer("The page number OpenBoxes returned."),
      totalPages: s.integer("Total page count reported by OpenBoxes, when present."),
      truncated: s.boolean("Whether more pages exist than were read."),
    }),
  }),
];
