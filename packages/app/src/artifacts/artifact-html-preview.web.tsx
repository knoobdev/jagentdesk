import { useMemo } from "react";
import { useRetainedPanelReleased } from "@/components/retained-panel";
import type { ArtifactHtmlPreviewProps } from "./artifact-html-preview";

// Live HTML/SVG artifact preview (web: electron renderer + guest web surface). Rendered in a
// heavily SANDBOXED iframe: allow-scripts for interactive artifacts, but NO allow-same-origin, so
// the artifact can't touch the app's origin, storage, cookies, or the parent DOM. Untrusted
// agent/guest-visible content — treat as hostile.
export function ArtifactHtmlPreview({ html }: ArtifactHtmlPreviewProps) {
  const style = useMemo<React.CSSProperties>(
    () => ({ width: "100%", height: "100%", border: "none", background: "#fff" }),
    [],
  );
  // A sandboxed frame is its own renderer process: a panel left for five minutes lets it go and
  // loads the artifact again when shown.
  const released = useRetainedPanelReleased();
  if (released) return <div style={style} />;
  return (
    <iframe
      title="Artifact preview"
      sandbox="allow-scripts"
      srcDoc={html}
      style={style}
      referrerPolicy="no-referrer"
    />
  );
}
