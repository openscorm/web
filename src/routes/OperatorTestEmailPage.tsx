import { useState } from "react";
import { Link } from "react-router-dom";
import { useMutation } from "@tanstack/react-query";

import { api, ApiError } from "@/lib/api";
import { useAuth } from "@/hooks/useAuth";
import { AppShell } from "@/components/AppShell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PageHeader } from "@/components/ui/page-header";

// One plain message through whichever transport this environment sends with,
// so an operator can see where email goes (SMTP or Clip) and what became of it
// without triggering a real password reset.

interface TestEmailResponse {
  sent: boolean;
  transport: string;
  detail: string;
}

function refusalMessage(error: unknown): string {
  if (error instanceof ApiError && error.problem && typeof error.problem === "object") {
    const message = (error.problem as { message?: unknown }).message;
    if (typeof message === "string" && message.length > 0) return message;
  }
  return "Could not send the test email. Try again.";
}

export function OperatorTestEmailPage() {
  const { user } = useAuth();
  // Starts as the operator's own address, the one inbox they can check.
  const [typed, setTyped] = useState<string | null>(null);
  const to = typed ?? user?.email ?? "";

  const send = useMutation({
    mutationFn: async (address: string) =>
      api<TestEmailResponse>("/api/operator/test-email", {
        method: "POST",
        body: JSON.stringify({ to: address }),
      }),
  });

  const result = send.data;

  return (
    <AppShell>
      <PageHeader
        className="mb-6"
        title="Operator: Test email"
        subtitle="Send a test message through this environment's mail transport"
        restricted={[
          "Operator access only. Your account must have the operator role.",
          "The /operator/test-email route is wrapped in RequireOperator; non-operators are redirected to their dashboard or library.",
          <>
            Enforced server-side by <code className="font-mono">POST /api/operator/test-email</code>
            , which returns 403 for non-operators.
          </>,
        ]}
      />

      <p className="mb-4">
        <Link to="/operator/dashboard" className="text-link text-sm hover:underline">
          Back to platform overview
        </Link>
      </p>

      <div className="border-border bg-card text-card-foreground max-w-xl rounded-xl border p-6">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (to.trim().length === 0) return;
            send.mutate(to.trim());
          }}
        >
          <label htmlFor="test-email-to" className="mb-1.5 block text-sm font-medium">
            Send to
          </label>
          <Input
            id="test-email-to"
            type="email"
            autoComplete="off"
            maxLength={254}
            value={to}
            disabled={send.isPending}
            onChange={(e) => setTyped(e.target.value)}
          />
          <p className="text-muted-foreground mt-2 text-xs">
            The message is tagged <span className="font-mono">Test</span>. A test environment
            delivers it only to an allowed recipient and shreds it for anyone else.
          </p>
          <div className="mt-4">
            <Button type="submit" disabled={send.isPending || to.trim().length === 0}>
              {send.isPending ? "Sending…" : "Send test email"}
            </Button>
          </div>
        </form>

        {send.isError && (
          <p role="alert" className="mt-4 text-sm text-red-600 dark:text-red-400">
            {refusalMessage(send.error)}
          </p>
        )}

        {result && !send.isPending && (
          <div
            role="status"
            className={`mt-5 rounded-lg border px-4 py-3 text-sm ${
              result.sent
                ? "border-green-300 bg-green-50 dark:border-green-900 dark:bg-green-950/40"
                : "border-red-300 bg-red-50 dark:border-red-900 dark:bg-red-950/40"
            }`}
          >
            <p className="font-semibold">{result.sent ? "Handed over" : "Not sent"}</p>
            <dl className="mt-2 space-y-1.5">
              <div className="flex justify-between gap-4">
                <dt className="text-muted-foreground">To</dt>
                <dd className="break-all">{send.variables}</dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-muted-foreground">Transport</dt>
                <dd className="text-right font-mono text-xs break-all">{result.transport}</dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-muted-foreground">{result.sent ? "Outcome" : "Error"}</dt>
                <dd className="text-right break-words">{result.detail}</dd>
              </div>
            </dl>
          </div>
        )}
      </div>
    </AppShell>
  );
}
