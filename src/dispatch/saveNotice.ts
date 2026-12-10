// What the dispatch content page shows once the save loop stops for good.
//
// The page is neutral chrome by requirement: the learner is inside their
// employer's training, so nothing here names a product. The notice sits over
// the course rather than replacing it, because the course itself still works;
// only the saving has stopped, and the learner needs to know before they do
// more work that will not be kept.
//
// Two answers, by what can fix the refusal:
// - 401 (the runtime token expired or is invalid) and 400: a fresh launch
//   mints a new token, so the learner reopens the course where they found it.
// - 403 (the provider's account is suspended) and 409 (the dispatch was
//   revoked): reopening gives the same answer, so the learner is pointed at
//   whoever provides the training.

export const SAVE_NOTICE_ID = "save-notice";

export interface SaveNoticeText {
  title: string;
  body: string;
}

export function saveRefusedText(status: number): SaveNoticeText {
  const title = "Your progress isn't being saved";
  if (status === 403 || status === 409) {
    return { title, body: "Contact your training provider." };
  }
  return {
    title,
    body: "Close this course and open it again from your training site to keep going.",
  };
}

export function showSaveRefusedNotice(doc: Document, status: number): HTMLElement {
  doc.getElementById(SAVE_NOTICE_ID)?.remove();

  const { title, body } = saveRefusedText(status);

  const notice = doc.createElement("div");
  notice.id = SAVE_NOTICE_ID;
  notice.setAttribute("role", "alert");
  Object.assign(notice.style, {
    position: "fixed",
    left: "50%",
    bottom: "16px",
    transform: "translateX(-50%)",
    zIndex: "2147483647",
    boxSizing: "border-box",
    width: "calc(100% - 32px)",
    maxWidth: "28rem",
    padding: "12px 16px",
    background: "#fff",
    color: "#333",
    border: "1px solid #d4d4d4",
    borderRadius: "8px",
    boxShadow: "0 4px 16px rgba(0, 0, 0, 0.15)",
    fontFamily: 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
    fontSize: "14px",
    lineHeight: "1.4",
  });

  const heading = doc.createElement("p");
  heading.textContent = title;
  Object.assign(heading.style, { margin: "0 0 4px", fontWeight: "600", color: "#111" });

  const text = doc.createElement("p");
  text.textContent = body;
  text.style.margin = "0";

  notice.append(heading, text);
  doc.body.appendChild(notice);
  return notice;
}
