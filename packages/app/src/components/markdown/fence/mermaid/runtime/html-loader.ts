import { useEffect, useState } from "react";

// The runtime page inlines Mermaid (about 3.5 MB). Web loads it as its own chunk the first time a
// diagram renders instead of with the startup bundle (spec 47.1 "load when needed").
let loaded: string | null = null;
let loading: Promise<string> | null = null;

export function loadMermaidRuntimeHtml(): Promise<string> {
  loading ??= import("./html.gen").then((module) => {
    loaded = module.mermaidRuntimeHtml;
    return loaded;
  });
  return loading;
}

export function useMermaidRuntimeHtml(): string | null {
  const [html, setHtml] = useState(loaded);
  useEffect(() => {
    if (html !== null) return;
    let live = true;
    const apply = async () => {
      const value = await loadMermaidRuntimeHtml();
      if (live) setHtml(value);
    };
    void apply();
    return () => {
      live = false;
    };
  }, [html]);
  return html;
}
