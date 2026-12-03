import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { LibraryPage } from "@/routes/LibraryPage";

// A course with live dispatches is refused by the server, because deleting its
// files would stop every copy in a client's LMS. The refusal has to reach the
// manager in the dialog they confirmed from; before, a failed delete left the
// dialog open with nothing said.

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: {
      accountKey: 1,
      accountId: "a",
      email: "m@acme.test",
      name: "Manager",
      tenantKey: 7,
      tenantHandle: "acme",
      tenantType: "Mini",
      isOperator: false,
      isManager: true,
      isLearner: false,
    },
    loading: false,
  }),
}));

const REFUSAL =
  "1 dispatch of this course are not revoked, and deleting the course would stop every copy already in a client's LMS. Revoke them on the Dispatch page in the app, then delete the course.";

const COURSE = {
  courseKey: 573,
  courseSlug: "h2s-awareness",
  title: "Hydrogen Sulfide Awareness",
  description: null,
  version: "1.2",
  tag: null,
  standard: "scorm",
  courseSizeInKB: 10,
  courseSize: "10 KB",
  uploadedAt: "2026-12-01T10:00:00Z",
  uploadedByEmail: "m@acme.test",
  attempts: 0,
  status: null,
  score: null,
  duration: null,
  launcherStatusHtml: "",
  launchUrl: "/launch/573",
  manageUrl: "/courses/573",
  restartUrl: null,
  sourceType: "package",
  documentVersion: null,
};

function json(body: unknown, status = 200, type = "application/json") {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": type } });
}

let deletes: number;

beforeEach(() => {
  deletes = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      if (url.endsWith("/api/tenants/7/courses/h2s-awareness") && method === "DELETE") {
        deletes += 1;
        return Promise.resolve(
          json(
            {
              type: "https://openscorm.com/errors/course-in-use",
              status: 409,
              title: "Course has live dispatches",
              detail: REFUSAL,
            },
            409,
            "application/problem+json",
          ),
        );
      }
      if (url.endsWith("/api/tenants/7/courses")) return Promise.resolve(json([COURSE]));
      return Promise.resolve(json({}));
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function renderPage() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={["/library"]}>
        <LibraryPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("LibraryPage delete", () => {
  it("says what a delete removes and what it keeps", async () => {
    renderPage();
    const user = userEvent.setup();

    await user.click(await screen.findByRole("button", { name: "Delete" }));

    const dialog = await screen.findByRole("dialog");
    expect(
      within(dialog).getByText(
        "This removes the package and any assignments nobody has opened. Records of learners who opened it stay in reports. It cannot be undone.",
      ),
    ).toBeInTheDocument();
  });

  it("shows the server's refusal in the dialog and keeps it open", async () => {
    renderPage();
    const user = userEvent.setup();

    await user.click(await screen.findByRole("button", { name: "Delete" }));
    await user.click(await screen.findByRole("button", { name: "Delete course" }));

    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(REFUSAL);
    expect(deletes).toBe(1);
  });

  it("clears the refusal when the dialog is closed and opened again", async () => {
    renderPage();
    const user = userEvent.setup();

    await user.click(await screen.findByRole("button", { name: "Delete" }));
    await user.click(await screen.findByRole("button", { name: "Delete course" }));
    expect(await screen.findByText(REFUSAL)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await user.click(await screen.findByRole("button", { name: "Delete" }));

    await screen.findByRole("dialog");
    expect(screen.queryByText(REFUSAL)).not.toBeInTheDocument();
  });
});
