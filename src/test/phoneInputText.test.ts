import { describe, expect, it } from "vitest";

// iPhone Safari and Chrome zoom the page in when a field whose text is under
// 16px is tapped, and most learners on a phone are on an iPhone. The pages a
// learner meets before reaching a course (sign-in and its organization
// chooser, enroll, forgot, reset and welcome, register and its continue step)
// render field text at 16px below the sm breakpoint and keep 15px above it.
// The viewport's maximum-scale would also stop the zoom, but it blocks pinch
// zoom too, so it is not used.
//
// A source scan, like tableScroll.test.ts: jsdom applies no media queries, and
// what regresses is a new field on one of these pages written with the old
// class.
const sources = import.meta.glob(
  [
    "../routes/LoginPage.tsx",
    "../routes/EnrollPage.tsx",
    "../routes/ForgotPasswordPage.tsx",
    "../routes/RegisterPage.tsx",
    "../routes/ResetPasswordPage.tsx",
    "../routes/SignupContinuePage.tsx",
    "../components/OrganizationChooser.tsx",
  ],
  { query: "?raw", import: "default", eager: true },
) as Record<string, string>;

describe("form fields on the learner's way in", () => {
  it("covers every page it names", () => {
    expect(Object.keys(sources)).toHaveLength(7);
  });

  it("use 16px text on a phone and 15px from the sm breakpoint up", () => {
    const offenders: string[] = [];
    let fields = 0;

    for (const [path, source] of Object.entries(sources)) {
      source.split("\n").forEach((line, index) => {
        // Field classes carry the input border colour; buttons never do.
        if (!line.includes("--color-input-border")) return;
        fields += 1;
        if (!line.includes("text-base") || !line.includes("sm:text-[15px]")) {
          offenders.push(`${path}:${index + 1}`);
        }
      });
    }

    expect(fields).toBeGreaterThanOrEqual(10);
    expect(offenders).toEqual([]);
  });
});
