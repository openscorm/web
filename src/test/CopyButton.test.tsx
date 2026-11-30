import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { CopyButton } from "@/components/ui/copy-button";

// A changed button label is not announced by a screen reader, so the outcome
// of a copy goes to a polite live region beside the button.

function stubClipboard(writeText: (text: string) => Promise<void>) {
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("CopyButton", () => {
  it("announces Copied once the clipboard accepts the link", async () => {
    // After setup: userEvent installs a clipboard of its own.
    const user = userEvent.setup();
    const writeText = vi.fn(() => Promise.resolve());
    stubClipboard(writeText);
    render(<CopyButton url="https://app.openscorm.com/lobby/enroll/acme/h2s" />);

    // Present and empty before any copy: a live region has to exist before
    // its text changes for the change to be read.
    const region = screen.getByRole("status");
    expect(region).toHaveAttribute("aria-live", "polite");
    expect(region.textContent).toBe("");

    await user.click(screen.getByRole("button", { name: "Copy" }));

    expect(writeText).toHaveBeenCalledWith("https://app.openscorm.com/lobby/enroll/acme/h2s");
    expect(region.textContent?.trim()).toBe("Copied");
  });

  it("changes the announcement on a second copy, so it is read again", async () => {
    const user = userEvent.setup();
    stubClipboard(() => Promise.resolve());
    render(<CopyButton url="https://example.test/a" />);
    const region = screen.getByRole("status");

    await user.click(screen.getByRole("button"));
    const first = region.textContent;
    await user.click(screen.getByRole("button"));

    expect(region.textContent).not.toBe(first);
    expect(region.textContent?.trim()).toBe("Copied");
  });

  it("announces Copy failed when the clipboard refuses", async () => {
    const user = userEvent.setup();
    stubClipboard(() => Promise.reject(new Error("denied")));
    render(<CopyButton url="https://example.test/a" />);

    await user.click(screen.getByRole("button", { name: "Copy" }));

    expect(screen.getByRole("status").textContent?.trim()).toBe("Copy failed");
    expect(screen.getByRole("button")).toHaveTextContent("Copy failed");
  });
});
