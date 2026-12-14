import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { OperatorTestEmailPage } from "@/routes/OperatorTestEmailPage";
import type { MeResponse } from "@/lib/types";

// An operator has to be able to see where an environment's email goes and
// whether it gets there, without resetting a real password to find out.

const operator: MeResponse = {
  accountKey: 1,
  accountId: "6f1c1e5e-0000-4000-8000-000000000001",
  email: "operator@mail.openscorm.test",
  name: "Ops Person",
  tenantKey: 1,
  tenantHandle: "openscorm",
  tenantType: "Custom",
  isOperator: true,
  isManager: true,
  isLearner: false,
  dispatchEnabled: true,
  environment: "test",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

let answer: Response;
let posted: string[];

beforeEach(() => {
  posted = [];
  answer = json({
    sent: true,
    transport: "Clip at https://clip.example/api/dispatches",
    detail: "handed to Clip (delivered)",
  });
  vi.stubGlobal(
    "fetch",
    vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (init?.method === "POST" && url.endsWith("/api/operator/test-email")) {
        posted.push((JSON.parse(String(init.body)) as { to: string }).to);
        return Promise.resolve(answer);
      }
      if (url.endsWith("/api/auth/me")) return Promise.resolve(json(operator));
      return Promise.reject(new Error(`unexpected fetch: ${url}`));
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function renderPage() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  qc.setQueryData(["auth", "me"], operator);
  render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={["/operator/test-email"]}>
        <OperatorTestEmailPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("OperatorTestEmailPage", () => {
  it("sends to the operator's own address by default and shows the outcome", async () => {
    const user = userEvent.setup();
    renderPage();

    expect(await screen.findByLabelText("Send to")).toHaveValue("operator@mail.openscorm.test");
    await user.click(screen.getByRole("button", { name: "Send test email" }));

    expect(await screen.findByText("Handed over")).toBeInTheDocument();
    expect(screen.getByText("Clip at https://clip.example/api/dispatches")).toBeInTheDocument();
    expect(screen.getByText("handed to Clip (delivered)")).toBeInTheDocument();
    expect(posted).toEqual(["operator@mail.openscorm.test"]);
  });

  it("shows the transport's error when the message was not sent", async () => {
    answer = json({
      sent: false,
      transport: "Clip at https://clip.example/api/dispatches",
      detail: "Clip could not be reached: No connection could be made.",
    });
    const user = userEvent.setup();
    renderPage();

    const input = await screen.findByLabelText("Send to");
    await user.clear(input);
    await user.type(input, "ana@example.org");
    await user.click(screen.getByRole("button", { name: "Send test email" }));

    expect(await screen.findByText("Not sent")).toBeInTheDocument();
    expect(
      screen.getByText("Clip could not be reached: No connection could be made."),
    ).toBeInTheDocument();
    expect(posted).toEqual(["ana@example.org"]);
  });

  it("shows the server's sentence when the address is refused", async () => {
    answer = json({ message: "Enter one email address." }, 400);
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole("button", { name: "Send test email" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Enter one email address.");
  });
});
