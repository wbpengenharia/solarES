// All recorder imports and script loading must live inside TelemetryProvider.load.
export const TELEMETRY_CONSENT_KEY = "crm:telemetry-consent:v1";
const CONSENT_DURATION = 180 * 24 * 60 * 60 * 1000;
const CONSENT_EVENT = "crm:telemetry-consent-changed";

export const SESSION_RECORDING_OPTIONS = Object.freeze({
  maskAllInputs: true,
  blockClass: "pii-mask",
  blockSelector: "input, textarea, select, [contenteditable], [data-sensitive]",
  maskTextSelector: "*",
  recordCanvas: false,
  recordCrossOriginIframes: false,
  collectFonts: false,
  recordHeaders: false,
  recordBody: false,
  streamNetworkBody: false,
  maskCapturedNetworkRequestFn: () => undefined,
  maskInputFn: () => "[redacted]",
  maskTextFn: () => "[redacted]",
});

export type TelemetryConsent = "unknown" | "granted" | "denied";
type ConsentRecord = { version: 1; provider: string; choice: Exclude<TelemetryConsent, "unknown">; timestamp: number };

function readRecord(provider: string): ConsentRecord | null {
  try {
    const record = JSON.parse(localStorage.getItem(TELEMETRY_CONSENT_KEY) || "null");
    if (record?.version !== 1 || record.provider !== provider ||
      !["granted", "denied"].includes(record.choice) ||
      !Number.isFinite(record.timestamp) || record.timestamp > Date.now() ||
      Date.now() - record.timestamp >= CONSENT_DURATION) return null;
    return record;
  } catch {
    return null;
  }
}

export function getTelemetryConsent(provider: string): TelemetryConsent {
  return readRecord(provider)?.choice ?? "unknown";
}

export function setTelemetryConsent(provider: string, choice: "granted" | "denied"): boolean {
  let saved = false;
  try {
    const record: ConsentRecord = { version: 1, provider, choice, timestamp: Date.now() };
    localStorage.setItem(TELEMETRY_CONSENT_KEY, JSON.stringify(record));
    saved = getTelemetryConsent(provider) === choice;
  } catch {
    // Storage failure must never grant consent. Revocation still stops this tab.
  }
  window.dispatchEvent(new CustomEvent(CONSENT_EVENT, { detail: { provider, choice, saved } }));
  return saved;
}

export function subscribeTelemetryConsent(listener: () => void): () => void {
  const storageListener = (event: StorageEvent) => {
    if (event.key === TELEMETRY_CONSENT_KEY || event.key === null) listener();
  };
  window.addEventListener(CONSENT_EVENT, listener);
  window.addEventListener("storage", storageListener);
  return () => {
    window.removeEventListener(CONSENT_EVENT, listener);
    window.removeEventListener("storage", storageListener);
  };
}

export interface TelemetryProvider {
  // Change this identifier whenever the provider, purpose or privacy policy changes.
  id: string;
  name: string;
  privacyUrl: string;
  // Load only: MUST NOT initialize, queue events or start recording on import.
  load: () => Promise<{ start: (options: typeof SESSION_RECORDING_OPTIONS) => () => void }>;
}

/** Starts nothing until opt-in; cancelling an in-flight load prevents initialization. */
export function mountConsentedTelemetry(provider: TelemetryProvider): () => void {
  let disposed = false;
  let pending = false;
  let generation = 0;
  let stopRecording: (() => void) | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let locallyDenied = false;

  const stop = () => {
    generation++;
    pending = false;
    clearTimeout(timer);
    const stopSession = stopRecording;
    stopRecording = undefined;
    stopSession?.();
  };

  const sync = () => {
    const record = readRecord(provider.id);
    if (disposed || locallyDenied || record?.choice !== "granted") {
      stop();
      return;
    }
    clearTimeout(timer);
    timer = setTimeout(sync, Math.min(record.timestamp + CONSENT_DURATION - Date.now(), 2 ** 31 - 1));
    if (pending || stopRecording) return;
    pending = true;
    const request = ++generation;
    void Promise.resolve().then(() => {
      if (disposed || request !== generation) return null;
      return provider.load();
    }).then((recorder) => {
      if (!recorder || disposed || request !== generation) return;
      pending = false;
      if (!locallyDenied && getTelemetryConsent(provider.id) === "granted") {
        stopRecording = recorder.start(SESSION_RECORDING_OPTIONS);
      }
    }).catch(() => {
      if (request === generation) {
        stop();
        // Do not send errors (which may contain PII) to another telemetry service.
        console.warn("Optional telemetry could not be started.");
      }
    });
  };

  const onChoice = (event: Event) => {
    const detail = (event as CustomEvent<{ provider: string; choice: string; saved: boolean }>).detail;
    if (detail.provider === provider.id) {
      locallyDenied = detail.choice === "denied" || !detail.saved;
    }
    sync();
  };
  const onStorage = (event: StorageEvent) => {
    if (event.key === TELEMETRY_CONSENT_KEY || event.key === null) {
      locallyDenied = false;
      sync();
    }
  };
  window.addEventListener(CONSENT_EVENT, onChoice);
  window.addEventListener("storage", onStorage);
  sync();
  return () => {
    disposed = true;
    window.removeEventListener(CONSENT_EVENT, onChoice);
    window.removeEventListener("storage", onStorage);
    stop();
  };
}

/** Adapter for a lazily loaded, isolated PostHog client; no SDK is installed by default. */
export interface PostHogRecorderClient {
  init: (key: string, options: Record<string, unknown>) => unknown;
  opt_in_capturing: (options: { captureEventName: false }) => void;
  startSessionRecording: () => void;
  stopSessionRecording: () => void;
  opt_out_capturing: () => void;
}

export function createPostHogProvider(
  config: { key: string; host: string; privacyUrl: string; consentId: string },
  loadClient: () => Promise<PostHogRecorderClient>,
): TelemetryProvider {
  return {
    id: config.consentId,
    name: "PostHog",
    privacyUrl: config.privacyUrl,
    load: async () => {
      const client = await loadClient();
      return {
        start: (sessionRecording) => {
          let active = true;
          const stop = () => {
            active = false;
            // Opt out first so stopping cannot flush a recording after revocation.
            try { client.opt_out_capturing(); }
            finally { client.stopSessionRecording(); }
          };
          try {
            client.init(config.key, {
              api_host: config.host,
              autocapture: false,
              capture_pageview: false,
              capture_pageleave: false,
              capture_exceptions: false,
              capture_performance: false,
              disable_surveys: true,
              advanced_disable_feature_flags: true,
              persistence: "memory",
              opt_out_capturing_by_default: true,
              disable_session_recording: true,
              person_profiles: "never",
              session_recording: sessionRecording,
              enable_recording_console_log: false,
              loaded: () => {
                if (!active) return;
                client.opt_in_capturing({ captureEventName: false });
                client.startSessionRecording();
              },
            });
          } catch (error) {
            stop();
            throw error;
          }
          return stop;
        },
      };
    },
  };
}
