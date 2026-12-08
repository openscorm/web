import { describe, expect, it } from "vitest";

import { documentTooLarge, packageTooLarge, sizeRefusalProps } from "@/lib/packageSize";

// The Library refuses an oversized file before it uploads, in
// the words the server would use, and stays quiet when the file fits or the
// capacity read has not arrived.
describe("packageTooLarge", () => {
  const mb = 1024 * 1024;

  it("is quiet when the file fits or nothing is known", () => {
    expect(packageTooLarge(100 * mb, { tenantType: "Trial", packageLimitMb: 100 })).toBeNull();
    expect(packageTooLarge(5000 * mb, undefined)).toBeNull();
  });

  it("names the Free plan and the plan that lifts the limit", () => {
    const message = packageTooLarge(250 * mb, { tenantType: "Trial", packageLimitMb: 100 });
    expect(message).toContain("250 MB");
    expect(message).toContain("Free plan");
    expect(message).toContain("Upgrade to Mini");
  });

  it("does not sell an upgrade on a paid plan", () => {
    const message = packageTooLarge(900 * mb, { tenantType: "Small", packageLimitMb: 800 });
    expect(message).toContain("800 MB");
    expect(message).not.toContain("Upgrade");
  });
});

// A PDF is capped at 200 MB on every plan, below the paid package limit, so
// a paid manager's 500 MB PDF is refused here rather than after the upload.
describe("documentTooLarge", () => {
  const mb = 1024 * 1024;

  it("is quiet at and under 200 MB", () => {
    expect(documentTooLarge(200 * mb)).toBeNull();
    expect(documentTooLarge(4 * mb)).toBeNull();
  });

  it("refuses a PDF the paid package limit would have let through", () => {
    const message = documentTooLarge(500 * mb);
    expect(message).toContain("500 MB");
    expect(message).toContain("200 MB on every plan");
    expect(message).not.toContain("Upgrade");
  });
});

// A Community tenant is stored as Trial but takes the paid limit, so its
// refusal must not offer the Free upgrade.
describe("packageTooLarge on Community", () => {
  const mb = 1024 * 1024;

  it("does not sell an upgrade when a Trial tenant already has the paid limit", () => {
    const message = packageTooLarge(900 * mb, { tenantType: "Trial", packageLimitMb: 800 });
    expect(message).toContain("800 MB");
    expect(message).not.toContain("Upgrade");
    expect(message).not.toContain("Free plan");
  });

  it("lets a Community package between the Free and paid limits through", () => {
    expect(packageTooLarge(500 * mb, { tenantType: "Trial", packageLimitMb: 800 })).toBeNull();
  });
});

// The browser's own refusals carry the server event's properties, so one
// PostHog query counts both, and refused_by tells them apart.
describe("sizeRefusalProps", () => {
  it("matches the server event and marks the browser as the refuser", () => {
    expect(sizeRefusalProps(250 * 1024 * 1024, "Trial", 200, "library_upload")).toEqual({
      current_tier: "Trial",
      limit_mb: 200,
      package_mb: 250,
      surface: "library_upload",
      refused_by: "browser",
    });
  });
});
