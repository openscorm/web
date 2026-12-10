// The dispatch shim's save loop, driven directly so the cases about refusal
// and retry do not need a booted launch page.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createSaveLoop, DEBOUNCE_MS, RETRY_MS } from "@/dispatch/saveLoop";

const SAVE_URL = "/api/dispatch/runtime/save?token=abc";

function respond(status: number) {
  return Promise.resolve({ ok: status >= 200 && status < 300, status } as Response);
}

let fetchMock: ReturnType<typeof vi.fn>;
let beacon: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.useFakeTimers();
  fetchMock = vi.fn(() => respond(200));
  beacon = vi.fn(() => true);
  vi.stubGlobal("fetch", fetchMock);
  vi.stubGlobal("navigator", { sendBeacon: beacon });
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function sentModels() {
  return fetchMock.mock.calls.map(([, init]) => JSON.parse((init as RequestInit).body as string));
}

describe("dispatch save loop", () => {
  it("saves a commit at once, with keepalive", async () => {
    const loop = createSaveLoop({ saveUrl: SAVE_URL, onRefused: vi.fn() });

    loop.commit({ "cmi.core.lesson_location": "page-1" });
    await vi.advanceTimersByTimeAsync(0);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(SAVE_URL);
    expect(init.method).toBe("POST");
    expect(init.keepalive).toBe(true);
    expect(sentModels()).toEqual([{ "cmi.core.lesson_location": "page-1" }]);
  });

  it("waits for a pause before saving changes, and sends the newest", async () => {
    const loop = createSaveLoop({ saveUrl: SAVE_URL, onRefused: vi.fn() });

    loop.dirty({ "cmi.core.lesson_location": "page-1" });
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS - 1);
    loop.dirty({ "cmi.core.lesson_location": "page-2" });
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS - 1);
    expect(fetchMock).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1);
    expect(sentModels()).toEqual([{ "cmi.core.lesson_location": "page-2" }]);
  });

  it("retries a 503 after 15 seconds and stops once a save lands", async () => {
    fetchMock.mockImplementationOnce(() => respond(503));
    const onRefused = vi.fn();
    const loop = createSaveLoop({ saveUrl: SAVE_URL, onRefused });

    loop.commit({ "cmi.core.lesson_location": "page-1" });
    await vi.advanceTimersByTimeAsync(RETRY_MS);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    await vi.advanceTimersByTimeAsync(RETRY_MS * 4);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(onRefused).not.toHaveBeenCalled();
  });

  it("retries when the network fails", async () => {
    fetchMock.mockImplementationOnce(() => Promise.reject(new TypeError("Failed to fetch")));
    const loop = createSaveLoop({ saveUrl: SAVE_URL, onRefused: vi.fn() });

    loop.commit({ "cmi.core.lesson_location": "page-1" });
    await vi.advanceTimersByTimeAsync(RETRY_MS);

    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("stops after a 401, reports it once, and sends nothing more", async () => {
    fetchMock.mockImplementation(() => respond(401));
    const onRefused = vi.fn();
    const loop = createSaveLoop({ saveUrl: SAVE_URL, onRefused });

    loop.commit({ "cmi.core.lesson_location": "page-1" });
    await vi.advanceTimersByTimeAsync(RETRY_MS * 4);
    loop.commit({ "cmi.core.lesson_location": "page-2" });
    loop.dirty({ "cmi.core.lesson_location": "page-3" });
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS + RETRY_MS);
    loop.beacon();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(onRefused).toHaveBeenCalledTimes(1);
    expect(onRefused).toHaveBeenCalledWith(401);
    expect(beacon).not.toHaveBeenCalled();
  });

  it("reports a 409 the same way", async () => {
    fetchMock.mockImplementation(() => respond(409));
    const onRefused = vi.fn();
    const loop = createSaveLoop({ saveUrl: SAVE_URL, onRefused });

    loop.commit({ "cmi.core.lesson_location": "page-1" });
    await vi.advanceTimersByTimeAsync(RETRY_MS);

    expect(onRefused).toHaveBeenCalledWith(409);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("reports once when two saves in flight are both refused", async () => {
    fetchMock.mockImplementation(() => respond(401));
    const onRefused = vi.fn();
    const loop = createSaveLoop({ saveUrl: SAVE_URL, onRefused });

    loop.commit({ "cmi.core.lesson_location": "page-1" });
    loop.commit({ "cmi.core.lesson_location": "page-2" });
    await vi.advanceTimersByTimeAsync(0);

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(onRefused).toHaveBeenCalledTimes(1);
  });

  it("hands the newest model to sendBeacon when the page goes away", () => {
    const loop = createSaveLoop({ saveUrl: SAVE_URL, onRefused: vi.fn() });

    loop.dirty({ "cmi.core.lesson_location": "page-4" });
    loop.beacon();

    expect(beacon).toHaveBeenCalledTimes(1);
    expect(beacon.mock.calls[0][0]).toBe(SAVE_URL);
  });
});
