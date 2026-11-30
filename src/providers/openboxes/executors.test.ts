import { describe, expect, it } from "vitest";
import { openBoxesActions } from "./actions.ts";
import { executors } from "./runtime.ts";

describe("openboxes provider surface", () => {
  it("exposes exactly two read-only actions", () => {
    expect(openBoxesActions.map((action) => action.name).sort()).toEqual(["list_locations", "list_stock_on_hand"]);
    expect(openBoxesActions.every((action) => action.operationType === "read")).toBe(true);
  });

  it("registers a handler for every declared action", () => {
    for (const action of openBoxesActions) {
      expect(typeof executors[`openboxes.${action.name}`]).toBe("function");
    }
  });

  it("declares the instance URL as credential input, not a hardcoded host", () => {
    const fields = (openBoxesActions[0].inputSchema as { properties: Record<string, unknown> }).properties;
    // The action input must NOT let the caller choose the host (ADR 0002).
    expect(Object.keys(fields)).not.toContain("baseUrl");
  });
});
