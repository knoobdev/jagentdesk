import { lazyComponent } from "@/utils/lazy-component";

// CodeMirror and its Vim mode load when the first file opens for editing (spec 47.1).
export const FileEditorView = lazyComponent(() =>
  import("./view").then((module) => module.FileEditorView),
);
