import { t as localize } from "./i18n";
import { openValidatedLink } from "./links";
import { getServer, isDesktop } from "./session";
import { toast } from "./toast";

export const WEBRTC_UNAVAILABLE_MESSAGE =
  "Voice chat requires WebRTC, which is unavailable in this WebView (common on some Linux WebKitGTK builds). Open Tiscord in your browser to join voice.";

export const WEBRTC_UNAVAILABLE_BROWSER_MESSAGE =
  "Voice chat requires WebRTC, which is unavailable in this browser. Update your browser or disable extensions blocking WebRTC.";

export interface WebRtcDiagnostics {
  supported: boolean;
  secureContext: boolean;
  rtcPeerConnection: boolean;
  rtcSessionDescription: boolean;
  mediaDevices: boolean;
  getUserMedia: boolean;
}

export function getWebRtcDiagnostics(): WebRtcDiagnostics {
  const hasWindow = typeof window !== "undefined";
  const hasNav = typeof navigator !== "undefined";
  const rtcPeerConnection = hasWindow && typeof window.RTCPeerConnection !== "undefined";
  const rtcSessionDescription = hasWindow && typeof window.RTCSessionDescription !== "undefined";
  const mediaDevices = hasNav && typeof navigator.mediaDevices === "object" && navigator.mediaDevices !== null;
  const getUserMedia = mediaDevices && typeof navigator.mediaDevices.getUserMedia === "function";
  return {
    supported: rtcPeerConnection && rtcSessionDescription,
    secureContext: hasWindow ? Boolean(window.isSecureContext) : false,
    rtcPeerConnection,
    rtcSessionDescription,
    mediaDevices,
    getUserMedia,
  };
}

export function formatWebRtcDiagnostics(diag: WebRtcDiagnostics = getWebRtcDiagnostics()): string {
  return [
    "WebRTC Capabilities:",
    `  supported: ${diag.supported}`,
    `  secureContext: ${diag.secureContext}`,
    `  RTCPeerConnection: ${diag.rtcPeerConnection ? "available" : "undefined"}`,
    `  RTCSessionDescription: ${diag.rtcSessionDescription ? "available" : "undefined"}`,
    `  mediaDevices: ${diag.mediaDevices ? "available" : "unavailable"}`,
    `  getUserMedia: ${diag.getUserMedia ? "available" : "unavailable"}`,
  ].join("\n");
}

export function isWebRtcSupported(): boolean {
  return getWebRtcDiagnostics().supported;
}

/** Returns only the origin of the configured server URL (never paths, queries, or tokens). */
export function getBrowserFallbackUrl(nodeId?: string | null): string | null {
  const raw = getServer(nodeId);
  if (!raw) return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    return url.origin;
  } catch {
    return null;
  }
}

export function notifyWebRtcUnavailable(nodeId?: string | null): void {
  const url = getBrowserFallbackUrl(nodeId);
  const message = isDesktop ? WEBRTC_UNAVAILABLE_MESSAGE : WEBRTC_UNAVAILABLE_BROWSER_MESSAGE;
  toast(
    message,
    "error",
    isDesktop && url ? { label: localize("Open in Browser"), onClick: () => void openValidatedLink(url) } : undefined,
  );
}
