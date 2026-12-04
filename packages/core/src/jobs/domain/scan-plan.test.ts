import { describe, expect, it } from "vitest";

import { maximumScanViewports, planScan } from "./scan-plan.js";

describe("planScan", () => {
  it.each([
    [undefined, undefined, "quick", ["desktop"]],
    ["quick", undefined, "quick", ["desktop"]],
    ["deep", undefined, "deep", ["mobile", "tablet", "desktop"]],
    [undefined, ["desktop", "mobile"], "custom", ["mobile", "desktop"]],
    ["custom", ["1920x1080"], "custom", ["1920x1080"]],
    [
      "custom",
      ["1440x1200", "1280x800", "1440x900"],
      "custom",
      ["desktop", "1440x900", "1440x1200"],
    ],
    ["custom", ["768x1024", "767x2160"], "custom", ["767x2160", "tablet"]],
  ])("plans %s with %j as %s at %j", (profile, viewports, planned, labels) => {
    const plan = planScan(profile, viewports);

    expect(plan).toMatchObject({ profile: planned, labels });
    expect(typeof plan !== "string" && plan.viewports.length).toBe(
      labels.length,
    );
  });

  it("gives each viewport its size, in the order of the labels", () => {
    expect(planScan("custom", ["1440x900", "mobile"])).toStrictEqual({
      profile: "custom",
      viewports: [
        { width: 390, height: 844 },
        { width: 1440, height: 900 },
      ],
      labels: ["mobile", "1440x900"],
    });
  });

  it.each([
    ["basic", undefined, "unsupported_profile"],
    ["", undefined, "unsupported_profile"],
    ["QUICK", undefined, "unsupported_profile"],
    ["basic", ["desktop"], "unsupported_profile"],
    ["quick", ["desktop"], "invalid_scan_plan"],
    ["deep", [], "invalid_scan_plan"],
    ["custom", undefined, "invalid_scan_plan"],
    ["custom", [], "unsupported_viewport"],
    [undefined, [], "unsupported_viewport"],
    ["custom", ["desktop", "1280x800"], "unsupported_viewport"],
    ["custom", ["mobile", "watch"], "unsupported_viewport"],
    [
      "custom",
      ["mobile", "tablet", "desktop", "1440x900"],
      "unsupported_viewport",
    ],
  ])("refuses %s with %j as %s", (profile, viewports, problem) => {
    expect(planScan(profile, viewports)).toBe(problem);
  });

  it("takes as many viewports as allowed", () => {
    expect(maximumScanViewports).toBe(3);
    expect(planScan("custom", ["320x320", "321x320", "322x320"])).toMatchObject(
      { labels: ["320x320", "321x320", "322x320"] },
    );
  });
});
