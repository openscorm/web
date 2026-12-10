// The dispatch shim's save loop: a debounced save while the learner works, an
// immediate save on LMSCommit/LMSFinish with keepalive, sendBeacon on
// pagehide, and a 15-second retry when a save fails in a way waiting can fix.
// None of these is a guarantee; residual loss on tab close is documented.
//
// A refusal no retry can fix stops the loop for good and is reported once, so
// the page can tell the learner. Most often that is the runtime token passing
// its 24 hours in a tab left open: nothing this page sends can succeed after
// that, and only a fresh launch mints a new token.
//
// Separate module from shim.ts so it can be tested without booting the shim.

import { isTransientSaveStatus } from "@/lib/saveRetry";
import type { DataModel } from "@/lib/scormDataModel";

export const DEBOUNCE_MS = 5_000;
export const RETRY_MS = 15_000;

export interface SaveLoopOptions {
  saveUrl: string;
  // Called once, with the status of the first refusal no retry can fix.
  onRefused: (status: number) => void;
}

export interface SaveLoop {
  // The model changed; save it once the learner pauses.
  dirty(data: DataModel): void;
  // The course committed; save now.
  commit(data: DataModel): void;
  // The page is going away; hand the newest model to sendBeacon.
  beacon(): void;
}

export function createSaveLoop({ saveUrl, onRefused }: SaveLoopOptions): SaveLoop {
  let latest: DataModel | null = null;
  let debounceTimer: number | undefined;
  let retryTimer: number | undefined;
  let refused = false;

  function clearRetry() {
    if (retryTimer !== undefined) {
      window.clearTimeout(retryTimer);
      retryTimer = undefined;
    }
  }

  function refuse(status: number) {
    clearRetry();
    if (refused) return;
    refused = true;
    console.error("openscorm dispatch save refused", status);
    onRefused(status);
  }

  async function flush(data: DataModel): Promise<void> {
    if (debounceTimer !== undefined) {
      window.clearTimeout(debounceTimer);
      debounceTimer = undefined;
    }
    if (refused) return;
    try {
      const res = await fetch(saveUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
        keepalive: true,
      });
      if (!res.ok && !isTransientSaveStatus(res.status)) {
        refuse(res.status);
        return;
      }
      if (!res.ok) throw new Error(`save ${res.status}`);
      clearRetry();
    } catch (err) {
      // The learner is never interrupted for a transient failure; the
      // latest snapshot wins whenever the next flush succeeds.
      console.error("openscorm dispatch save failed", err);
      if (retryTimer === undefined && !refused) {
        retryTimer = window.setTimeout(() => {
          retryTimer = undefined;
          if (latest) void flush(latest);
        }, RETRY_MS);
      }
    }
  }

  return {
    dirty(data) {
      latest = data;
      if (debounceTimer !== undefined) window.clearTimeout(debounceTimer);
      debounceTimer = window.setTimeout(() => {
        debounceTimer = undefined;
        if (latest) void flush(latest);
      }, DEBOUNCE_MS);
    },
    commit(data) {
      latest = data;
      void flush(data);
    },
    beacon() {
      if (!latest || refused) return;
      // sendBeacon survives page teardown where fetch may not. A same-origin
      // JSON blob avoids any preflight.
      navigator.sendBeacon(
        saveUrl,
        new Blob([JSON.stringify(latest)], { type: "application/json" }),
      );
    },
  };
}
