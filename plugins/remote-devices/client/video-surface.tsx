import { forwardRef, useCallback, useImperativeHandle, useMemo, useRef } from "react";
import { Platform, View } from "react-native";
import { WebView, type WebViewMessageEvent } from "react-native-webview";
import { StyleSheet } from "react-native-unistyles";
import { avcCodecString } from "./h264";
import { VideoGate, type VideoPacket } from "./video";

// H.264 on the phone app (ADR-0076 §1, docs/remote-devices.md): React Native has no decoder of
// its own, and the system WebView does — WKWebView on iOS 17+ and Android's Chromium WebView both
// ship WebCodecs. So the cheapest working path is a tiny page with a canvas and a VideoDecoder:
// packets go in through postMessage (base64), the page draws each frame as it decodes and reports
// back. Which packets go in (keyframe gating, requests) is decided here with the same `VideoGate`
// as the web build. A page without WebCodecs reports that at load and the view falls back to JPEG.
// Electron and browsers use `video-surface.web.tsx` instead.

export interface VideoSurfaceHandle {
  push(packet: VideoPacket): void;
  /** Forget the stream: the next packet must be a keyframe. */
  reset(): void;
  /** Packets the decoder side dropped since the last call (for `live.feedback`). */
  takeDropped(): number;
  /** PNG data URL of the last drawn frame (tests, screenshots); null when nothing drew. */
  snapshot(): string | null;
}

export interface VideoSurfaceProps {
  /** `contain` fills the stage; a size draws at that many layout pixels (100 % zoom). */
  fit: "contain" | { width: number; height: number };
  onKeyframeNeeded(reason: string): void;
  onRendered(info: { decodeMs: number; capturedAtMs?: number }): void;
  /** This platform or this stream's profile cannot be decoded: fall back to JPEG. */
  onUnsupported(reason: string): void;
  testID?: string;
}

/**
 * Optimistic: iOS 17+ and Android WebViews have WebCodecs. The page confirms at load; a WebView
 * without it answers `unsupported` and the view goes back to JPEG.
 */
export function videoDecodeSupport(): Promise<boolean> {
  if (Platform.OS === "android") return Promise.resolve(true);
  if (Platform.OS === "ios") {
    const major = Number.parseInt(String(Platform.Version), 10);
    return Promise.resolve(Number.isFinite(major) && major >= 17);
  }
  return Promise.resolve(false);
}

const PAGE = `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1">
<style>html,body{margin:0;height:100%;background:transparent;overflow:hidden}
canvas{width:100%;height:100%;object-fit:contain;display:block}</style></head><body><canvas id="c"></canvas>
<script>
var post=function(m){window.ReactNativeWebView.postMessage(JSON.stringify(m));};
var canvas=document.getElementById("c"),ctx=canvas.getContext("2d"),dec=null,started={};
function bytes(s){var b=atob(s),u=new Uint8Array(b.length);for(var i=0;i<b.length;i++)u[i]=b.charCodeAt(i);return u;}
function create(){dec=new VideoDecoder({output:function(f){var s=started[f.timestamp];delete started[f.timestamp];
if(canvas.width!==f.displayWidth)canvas.width=f.displayWidth;if(canvas.height!==f.displayHeight)canvas.height=f.displayHeight;
ctx.drawImage(f,0,0);f.close();post({t:"r",d:s?performance.now()-s.at:0,c:s?s.cap:null,q:dec?dec.decodeQueueSize:0});},
error:function(){dec=null;started={};post({t:"e"});}});}
function onMessage(ev){var m;try{m=JSON.parse(ev.data);}catch(e){return;}
if(m.t==="reset"){started={};if(dec&&dec.state!=="closed")dec.reset();return;}
if(m.t==="snap"){post({t:"snap",u:canvas.toDataURL("image/png")});return;}
if(m.t!=="p")return;try{if(m.cfg){if(!dec||dec.state==="closed")create();dec.configure({codec:m.cfg,optimizeForLatency:true});}
if(!dec||dec.state!=="configured")return;started[m.ts]={at:performance.now(),cap:m.cap};
dec.decode(new EncodedVideoChunk({type:m.k?"key":"delta",timestamp:m.ts,data:bytes(m.d)}));}catch(e){dec=null;post({t:"e"});}}
document.addEventListener("message",onMessage);window.addEventListener("message",onMessage);
(function(){if(typeof VideoDecoder!=="function"){post({t:"ready",s:false});return;}
VideoDecoder.isConfigSupported({codec:"avc1.42E01F",optimizeForLatency:true}).then(function(r){post({t:"ready",s:!!r.supported});},
function(){post({t:"ready",s:false});});})();
</script></body></html>`;

const SOURCE = { html: PAGE };
const ORIGINS = ["*"];

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000)
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

export const VideoSurface = forwardRef<VideoSurfaceHandle, VideoSurfaceProps>(function VideoSurface(
  { fit, onKeyframeNeeded, onRendered, onUnsupported, testID },
  ref,
) {
  const web = useRef<WebView | null>(null);
  const latest = useRef({ onKeyframeNeeded, onRendered, onUnsupported });
  latest.current = { onKeyframeNeeded, onRendered, onUnsupported };
  const state = useRef({ ready: false, queue: 0, snapshot: null as string | null });
  const gate = useMemo(
    () =>
      new VideoGate({
        requestKeyframe: (reason) => latest.current.onKeyframeNeeded(reason),
        now: () => Date.now(),
        codecOf: (packet) => avcCodecString(packet.data),
      }),
    [],
  );

  useImperativeHandle(
    ref,
    () => ({
      push(packet) {
        if (!state.current.ready) return;
        const decision = gate.accept(packet, state.current.queue);
        if (decision.kind === "drop") return;
        web.current?.postMessage(
          JSON.stringify({
            t: "p",
            ...(decision.kind === "configure" ? { cfg: decision.codec } : {}),
            k: packet.keyframe,
            ts: packet.tsUs,
            cap: packet.capturedAtMs ?? null,
            d: toBase64(packet.data),
          }),
        );
      },
      reset() {
        gate.reset();
        web.current?.postMessage(JSON.stringify({ t: "reset" }));
      },
      takeDropped: () => gate.takeDropped(),
      snapshot: () => state.current.snapshot,
    }),
    [gate],
  );

  const onMessage = useCallback(
    (event: WebViewMessageEvent) => {
      let message: {
        t?: string;
        s?: boolean;
        d?: number;
        c?: number | null;
        q?: number;
        u?: string;
      };
      try {
        message = JSON.parse(event.nativeEvent.data) as typeof message;
      } catch {
        return;
      }
      if (message.t === "ready") {
        if (message.s) {
          state.current.ready = true;
          gate.reset();
          latest.current.onKeyframeNeeded("subscribe");
        } else latest.current.onUnsupported("WebView without WebCodecs H.264");
      } else if (message.t === "r") {
        state.current.queue = message.q ?? 0;
        latest.current.onRendered({
          decodeMs: message.d ?? 0,
          ...(typeof message.c === "number" ? { capturedAtMs: message.c } : {}),
        });
      } else if (message.t === "e") gate.decodeFailed();
      else if (message.t === "snap" && message.u) state.current.snapshot = message.u;
    },
    [gate],
  );

  const sizeStyle = useMemo(
    () => (fit === "contain" ? styles.fill : { width: fit.width, height: fit.height }),
    [fit],
  );
  return (
    <View style={[styles.host, sizeStyle]} testID={testID}>
      <WebView
        ref={web}
        source={SOURCE}
        originWhitelist={ORIGINS}
        onMessage={onMessage}
        javaScriptEnabled
        scrollEnabled={false}
        style={styles.web}
      />
    </View>
  );
});

const styles = StyleSheet.create({
  // The stage above takes the touches; the page only draws.
  host: { pointerEvents: "none", overflow: "hidden" },
  fill: { width: "100%", height: "100%" },
  web: { flex: 1, backgroundColor: "transparent" },
});
