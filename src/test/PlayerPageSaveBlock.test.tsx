import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import type { SaveBlock, ScormRuntimeOptions } from "@/lib/scormApi";
import { PlayerPage } from "@/routes/PlayerPage";

// A player tab whose session had ended kept the learner working with nothing
// saved and no sign of it. The transport now stops and reports the block
// (scormApi.test.ts); these tests pin what the page does with that report:
// tell the learner, keep the course open, and send their progress once they
// have signed in again in another tab.

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: {
      accountKey: 42,
      accountId: "a",
      email: "learner@acme.test",
      name: "Learner",
      tenantKey: 7,
      tenantHandle: "acme",
      tenantType: "Mini",
      isOperator: false,
      isManager: false,
      isLearner: true,
    },
    loading: false,
  }),
}));

const resumeSaving = vi.fn();
let onSaveBlocked: ((block: SaveBlock | null) => void) | undefined;

vi.mock("@/lib/scormApi", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/scormApi")>();
  return {
    ...actual,
    createSessionRuntime: (opts: ScormRuntimeOptions) => {
      onSaveBlocked = opts.onSaveBlocked;
      return {
        runtime: { LMSFinish: vi.fn() },
        standard: "1.2",
        dispose: vi.fn(),
        resumeSaving,
      };
    },
  };
});

let meStatus = 200;
let meAccountKey = 42;

function json(body: unknown, status = 200) {
  return Promise.resolve(
    new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }),
  );
}

beforeEach(() => {
  resumeSaving.mockReset();
  onSaveBlocked = undefined;
  meStatus = 200;
  meAccountKey = 42;
  vi.stubGlobal(
    "matchMedia",
    vi.fn().mockReturnValue({ matches: true, addEventListener() {}, removeEventListener() {} }),
  );
  vi.stubGlobal(
    "fetch",
    vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/api/auth/me")) {
        return meStatus === 200
          ? json({ accountKey: meAccountKey, isOperator: false })
          : json({ message: "No active session." }, meStatus);
      }
      return json({
        standard: "scorm",
        scormVersion: "1.2",
        courseKey: 290,
        title: "Confined Space Entry",
        launchUrl: "https://content.example.test/index.html",
        learnerKey: 42,
        attemptKey: 9,
        learnerEmail: "learner@acme.test",
        exitUrl: null,
      });
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

async function renderPlayer() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={["/play/290"]}>
        <Routes>
          <Route path="/play/:courseKey" element={<PlayerPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  await screen.findByTitle("Confined Space Entry");
}

describe("player when a save is refused", () => {
  it("tells the learner their session ended and keeps the course open", async () => {
    await renderPlayer();
    act(() => onSaveBlocked?.("signed-out"));

    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("Your session has ended");
    expect(alert).toHaveTextContent("Sign in again as learner@acme.test");
    expect(screen.getByTitle("Confined Space Entry")).toBeInTheDocument();
  });

  it("opens sign-in in a new tab, so the course and its progress stay here", async () => {
    const open = vi.fn();
    vi.stubGlobal("open", open);
    await renderPlayer();
    act(() => onSaveBlocked?.("signed-out"));

    await userEvent.click(screen.getByRole("button", { name: "Sign in" }));

    expect(open).toHaveBeenCalledWith("/login", "_blank", "noopener");
  });

  it("sends the progress once the same learner is signed in again", async () => {
    await renderPlayer();
    act(() => onSaveBlocked?.("signed-out"));

    await userEvent.click(screen.getByRole("button", { name: "I've signed in" }));

    await waitFor(() => expect(resumeSaving).toHaveBeenCalledTimes(1));
  });

  it("checks again when the learner comes back to the tab", async () => {
    await renderPlayer();
    act(() => onSaveBlocked?.("signed-out"));

    act(() => {
      window.dispatchEvent(new Event("focus"));
    });

    await waitFor(() => expect(resumeSaving).toHaveBeenCalledTimes(1));
  });

  it("sends nothing while still signed out, or signed in as someone else", async () => {
    await renderPlayer();
    act(() => onSaveBlocked?.("signed-out"));

    meStatus = 401;
    await userEvent.click(screen.getByRole("button", { name: "I've signed in" }));
    meStatus = 200;
    meAccountKey = 77;
    await userEvent.click(screen.getByRole("button", { name: "I've signed in" }));

    await waitFor(() =>
      expect(
        vi.mocked(fetch).mock.calls.filter(([u]) => String(u).includes("/api/auth/me")),
      ).toHaveLength(2),
    );
    expect(resumeSaving).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toBeInTheDocument();
  });

  it("clears the notice once a save lands", async () => {
    await renderPlayer();
    act(() => onSaveBlocked?.("signed-out"));
    act(() => onSaveBlocked?.(null));

    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("asks the learner to reopen the course when the refusal is not about signing in", async () => {
    await renderPlayer();
    act(() => onSaveBlocked?.("refused"));

    expect(screen.getByRole("alert")).toHaveTextContent("Your progress isn't being saved");
    expect(screen.queryByRole("button", { name: "Sign in" })).not.toBeInTheDocument();
  });
});
