import { useEffect, useState } from "react";

// The runtime page inlines Mermaid (about 3.5 MB). Web loads it as its own chunk the first time a
// diagram renders instead of with the startup bundle (spec 47.1 "load when needed").
let loaded: string | null = null;
let loading: Promise<string> | null = null;

export function loadMermaidRuntimeHtml(): Promise<string> {
  // A failed load is forgotten, so the next diagram that mounts tries the chunk again.
  loading ??= import("./html.gen").then(
    (module) => {
      loaded = module.mermaidRuntimeHtml;
      return loaded;
    },
    (error: unknown) => {
      loading = null;
      throw error;
    },
  );
  return loading;
}

export type MermaidRuntimeHtmlState =
  | { status: "loading" }
  | { status: "loaded"; html: string }
  | { status: "failed" };

export function useMermaidRuntimeHtml(): MermaidRuntimeHtmlState {
  const [state, setState] = useState<MermaidRuntimeHtmlState>(() =>
    loaded === null ? { status: "loading" } : { status: "loaded", html: loaded },
  );
  const settled = state.status !== "loading";
  useEffect(() => {
    if (settled) return;
    let live = true;
    const apply = async () => {
      try {
        const html = await loadMermaidRuntimeHtml();
        if (live) setState({ status: "loaded", html });
      } catch {
        if (live) setState({ status: "failed" });
      }
    };
    void apply();
    return () => {
      live = false;
    };
  }, [settled]);
  return state;
}
