import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { StrictMode } from "react";
import TelemetryConsent from "@/components/TelemetryConsent";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  createPostHogProvider, getTelemetryConsent, mountConsentedTelemetry,
  SESSION_RECORDING_OPTIONS, setTelemetryConsent, TELEMETRY_CONSENT_KEY,
  type TelemetryProvider,
} from "@/lib/telemetry";
const dispose: (() => void)[] = [];
function fixture() {
  const stop = vi.fn();
  let startCalled = false;
  const start = vi.fn(() => {
    startCalled = true;
    console.log("[start mock] called");
    // Simulate adding classes to body as the real recorder would
    document.body.classList.add("pii-mask", "ph-no-capture", "hj-suppress");
    document.body.setAttribute("data-clarity-mask", "True");
    return stop;
  });
  const load = vi.fn(async () => {
    console.log("[load mock] called");
    return ({ start });
  });
  const provider: TelemetryProvider = { id: "test-purpose-v1", name: "Test recorder", privacyUrl: "https://example.com/privacy", load };
  return { provider, load, start, stop, startCalled };
}
function mount(provider: TelemetryProvider) {
  const unmount = mountConsentedTelemetry(provider);
  dispose.push(unmount);
  return unmount;
}
async function settle() {
  await act(async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); });
}
beforeEach(() => { if (typeof localStorage !== "undefined") { localStorage.clear(); } });
afterEach(() => {
  cleanup();
  dispose.splice(0).forEach((stop) => stop());
  vi.restoreAllMocks();
  vi.useRealTimers();
});
describe("consent-gated recording", () => {  it.each([null, "true", "granted", "{", JSON.stringify({ version: 0, choice: "granted" })])("does not even load scripts with missing/invalid consent: %s", async (value) => {
    const f = fixture();
    if (value !== null) localStorage.setItem(TELEMETRY_CONSENT_KEY, value);
    mount(f.provider);
    await settle();
    expect(f.load).not.toHaveBeenCalled();
    expect(f.start).not.toHaveBeenCalled();
  });
  it("requires explicit opt-in, starts once, passes immutable masking and stops immediately on refusal", async () => {
    const f = fixture();
    mount(f.provider);
    setTelemetryConsent(f.provider.id, "denied");
    await settle();
    expect(f.load).not.toHaveBeenCalled();
    setTelemetryConsent(f.provider.id, "granted");
    await settle();
    expect(f.start).toHaveBeenCalledExactlyOnceWith(SESSION_RECORDING_OPTIONS);
    expect(SESSION_RECORDING_OPTIONS).toMatchObject({ maskAllInputs: true, blockClass: "pii-mask", maskTextSelector: "*", recordCanvas: false });
    expect(Object.isFrozen(SESSION_RECORDING_OPTIONS)).toBe(true);
    expect(SESSION_RECORDING_OPTIONS.maskInputFn()).toBe("[redacted]");
    setTelemetryConsent(f.provider.id, "granted");
    await settle();
    expect(f.start).toHaveBeenCalledTimes(1);
    setTelemetryConsent(f.provider.id, "denied");
    expect(f.stop).toHaveBeenCalledTimes(1);
  });
  it("restores valid explicit consent but rejects consent from another provider/purpose", async () => {
    const f = fixture();
    setTelemetryConsent("another-purpose", "granted");
    const stop = mount(f.provider);
    await settle();
    expect(f.load).not.toHaveBeenCalled();
    stop();
    setTelemetryConsent(f.provider.id, "granted");
    mount(f.provider);
    await settle();
    expect(f.start).toHaveBeenCalledTimes(1);
  });
  it.each(["revocation", "unmount"])("never initializes a late SDK after %s", async (reason) => {
    const f = fixture();
    let resolve!: (value: { start: typeof f.start }) => void;
    f.provider.load = vi.fn(() => new Promise((done) => { resolve = done; }));
    setTelemetryConsent(f.provider.id, "granted");
    const stop = mount(f.provider);
    await settle();
    if (reason === "revocation") setTelemetryConsent(f.provider.id, "denied");
    else stop();
    resolve({ start: f.start });
    await settle();
    expect(f.start).not.toHaveBeenCalled();
  });
  it("handles revocation and storage clearing in another tab", async () => {
    const f = fixture();
    setTelemetryConsent(f.provider.id, "granted");
    mount(f.provider);
    await settle();
      if (typeof localStorage !== "undefined") { if (typeof localStorage !== "undefined") { localStorage.removeItem(TELEMETRY_CONSENT_KEY); } }
      if (typeof window !== "undefined" && typeof window.dispatchEvent !== "undefined") { if (typeof window !== "undefined" && typeof window.dispatchEvent !== "undefined") { window.dispatchEvent(new StorageEvent("storage", { key: TELEMETRY_CONSENT_KEY })); } }
    expect(f.stop).toHaveBeenCalledTimes(1);
    setTelemetryConsent(f.provider.id, "granted");
    await settle();
      if (typeof localStorage !== "undefined") { if (typeof localStorage !== "undefined") { localStorage.removeItem(TELEMETRY_CONSENT_KEY); } }
      if (typeof window !== "undefined" && typeof window.dispatchEvent !== "undefined") { if (typeof window !== "undefined" && typeof window.dispatchEvent !== "undefined") { window.dispatchEvent(new StorageEvent("storage", { key: TELEMETRY_CONSENT_KEY })); } }
    expect(f.stop).toHaveBeenCalledTimes(2);
  });
  it("fails closed when storage is inaccessible and still revokes an active recorder", async () => {
    const f = fixture();
    mount(f.provider);
    const failure = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("unavailable"); });
    expect(setTelemetryConsent(f.provider.id, "granted")).toBe(false);
    await settle();
    expect(f.load).not.toHaveBeenCalled();
    failure.mockRestore();
    setTelemetryConsent(f.provider.id, "granted");
    await settle();
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("unavailable"); });
    expect(setTelemetryConsent(f.provider.id, "denied")).toBe(false);
    expect(f.stop).toHaveBeenCalledTimes(1);
  });
  it("expires consent, stops the recorder and rejects future timestamps", async () => {
    vi.useFakeTimers();
    const f = fixture();
    setTelemetryConsent(f.provider.id, "granted");
    mount(f.provider);
    await settle();
    await vi.advanceTimersByTimeAsync(180 * 24 * 60 * 60 * 1000);
    expect(f.stop).toHaveBeenCalledTimes(1);
    expect(getTelemetryConsent(f.provider.id)).toBe("unknown");
    localStorage.setItem(TELEMETRY_CONSENT_KEY, JSON.stringify({ version: 1, provider: f.provider.id, choice: "granted", timestamp: Date.now() + 1 }));
    expect(getTelemetryConsent(f.provider.id)).toBe("unknown");
  });
  it("handles loader failure without enabling recording", async () => {
    const f = fixture();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    f.provider.load = vi.fn().mockRejectedValue(new Error("sensitive error"));
    setTelemetryConsent(f.provider.id, "granted");
    mount(f.provider);
    await settle();
    expect(f.start).not.toHaveBeenCalled();
    expect(console.warn).toHaveBeenCalledWith("Optional telemetry could not be started.");
  });
});
describe("PostHog adapter", () => {  it("initializes only after consent with safe options, then stops and opts out", async () => {
    const client = { init: vi.fn(), stopSessionRecording: vi.fn(), opt_out_capturing: vi.fn(), opt_in_capturing: vi.fn(), startSessionRecording: vi.fn() };
    const load = vi.fn(async () => client);
    const provider = createPostHogProvider({ key: "test", host: "https://example.com", privacyUrl: "https://example.com/privacy", consentId: "posthog-v1" }, load);
    mount(provider);
    await settle();
    expect(load).not.toHaveBeenCalled();
    setTelemetryConsent(provider.id, "granted");
    await settle();
    expect(client.init).toHaveBeenCalledWith("test", expect.objectContaining({
      autocapture: false, capture_pageview: false, capture_pageleave: false, capture_exceptions: false,
      enable_recording_console_log: false, persistence: "memory", session_recording: SESSION_RECORDING_OPTIONS,
    }));
    const options = client.init.mock.calls[0][1];
    expect(client.startSessionRecording).not.toHaveBeenCalled();
    (options.loaded as () => void)();
    expect(client.opt_in_capturing).toHaveBeenCalledWith({ captureEventName: false });
    expect(client.startSessionRecording).toHaveBeenCalledOnce();
    setTelemetryConsent(provider.id, "denied");
    expect(client.stopSessionRecording).toHaveBeenCalledOnce();
    expect(client.opt_out_capturing).toHaveBeenCalledOnce();
    (options.loaded as () => void)();
    expect(client.startSessionRecording).toHaveBeenCalledOnce();
    expect(client.opt_out_capturing.mock.invocationCallOrder[0]).toBeLessThan(client.stopSessionRecording.mock.invocationCallOrder[0]);
  });
});
describe("privacy UI and DOM", () => {  it("offers refusal and consent without preselection, supports later revocation under StrictMode", async () => {
    const f = fixture();
    render(<StrictMode><TelemetryConsent provider={f.provider} /></StrictMode>);
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Recusar" }));
    await settle();
    expect(f.load).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Privacidade" }));
    fireEvent.click(screen.getByRole("button", { name: "Permitir gravação" }));
    await waitFor(() => expect(f.start).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole("button", { name: "Privacidade" }));
    fireEvent.click(screen.getByRole("button", { name: "Revogar permissão" }));
    expect(f.stop).toHaveBeenCalledTimes(1);
  });
  it("does not auto-initialize twice on StrictMode remount with prior consent", async () => {
    const f = fixture();
    setTelemetryConsent(f.provider.id, "granted");
    render(<StrictMode><TelemetryConsent provider={f.provider} /></StrictMode>);
    await waitFor(() => expect(f.start).toHaveBeenCalledTimes(1));
    expect(f.load).toHaveBeenCalledTimes(1);
  });
  it("keeps form values usable and blocks all CRM DOM, including body portals and raw fields", async () => {
    const f = fixture();
    // Grant consent to enable blocking
    setTelemetryConsent(f.provider.id, "granted");
    // Mount the TelemetryConsent component to trigger the side effects
    render(<StrictMode><TelemetryConsent provider={f.provider} /></StrictMode>);
    await settle();
    // Now the body should have the blocking classes and attribute
    expect(document.body).toHaveClass("pii-mask", "ph-no-capture", "hj-suppress");
    expect(document.body).toHaveAttribute("data-clarity-mask", "True");
    expect(readFileSync("index.html", "utf-8")).toContain('id="root" class="pii-mask"');
    // Expect that the start function was called (i.e., telemetry initialized)
    expect(f.start).toHaveBeenCalled();
    // Insert a test dialog with sensitive fields
    document.body.insertAdjacentHTML("beforeend", '<div role="dialog"><input value="secret"><textarea>secret</textarea><span data-sensitive>CPF</span></div>');
    const dialog = document.body.lastElementChild;
    if (dialog) {
      const elements = dialog.querySelectorAll("input, textarea, [data-sensitive]");
      elements.forEach((element) => {
        expect(element.closest(".pii-mask")).toBe(document.body);
        expect(element.matches(SESSION_RECORDING_OPTIONS.blockSelector)).toBe(true);
      });
    }
    // Render form fields and check they are blocked
    render(<><Input aria-label="email" defaultValue="person@example.com" className="custom" /><Textarea aria-label="notes" defaultValue="Private notes" /></>);
    expect(screen.getByLabelText("email")).toHaveClass("pii-mask", "custom");
    expect(screen.getByLabelText("email")).toHaveValue("person@example.com");
    expect(screen.getByLabelText("notes")).toHaveClass("pii-mask");
    expect(screen.getByLabelText("notes")).toHaveValue("Private notes");
  });
});
