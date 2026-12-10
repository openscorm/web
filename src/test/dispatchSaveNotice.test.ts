// The notice the dispatch content page shows once its saves are refused for
// good. Neutral chrome: it must not name a product.

import { afterEach, describe, expect, it } from "vitest";

import { SAVE_NOTICE_ID, saveRefusedText, showSaveRefusedNotice } from "@/dispatch/saveNotice";

afterEach(() => {
  document.body.innerHTML = "";
});

describe("dispatch save notice", () => {
  it("asks the learner to reopen the course when the token expired", () => {
    const notice = showSaveRefusedNotice(document, 401);

    expect(notice.getAttribute("role")).toBe("alert");
    expect(notice.textContent).toContain("Your progress isn't being saved");
    expect(notice.textContent).toContain(
      "Close this course and open it again from your training site to keep going.",
    );
  });

  it("gives a 400 the same answer as a 401", () => {
    expect(saveRefusedText(400)).toEqual(saveRefusedText(401));
  });

  it.each([403, 409])("points the learner at their training provider for a %i", (status) => {
    const { body } = saveRefusedText(status);

    expect(body).toBe("Contact your training provider.");
  });

  it("shows one notice however often it is called", () => {
    showSaveRefusedNotice(document, 401);
    showSaveRefusedNotice(document, 409);

    const notices = document.querySelectorAll(`#${SAVE_NOTICE_ID}`);
    expect(notices).toHaveLength(1);
    expect(notices[0].textContent).toContain("Contact your training provider.");
  });

  it("names no product", () => {
    const notice = showSaveRefusedNotice(document, 401);

    expect(notice.textContent?.toLowerCase()).not.toContain("openscorm");
  });

  it("leaves the course frame in place", () => {
    const frame = document.createElement("iframe");
    frame.id = "course-frame";
    document.body.appendChild(frame);

    showSaveRefusedNotice(document, 401);

    expect(document.getElementById("course-frame")).not.toBeNull();
  });
});
