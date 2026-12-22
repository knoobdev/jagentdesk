import { describe, expect, it } from "vitest";
import { compile } from "./core";
import { splitTimelineMessage } from "./segment";

const SPEC = 'Card("a", [Text("x")])';

function block(text: string) {
  return splitTimelineMessage(text, "complete")?.items.find((item) => item.kind === "genui-block")?.data as
    | { code: string; complete: boolean }
    | undefined;
}

describe("splitTimelineMessage fence detection", () => {
  it("finds a fence nested in a list item and strips its indent", () => {
    const text = ["- Results", "", "    ```ui", `    ${SPEC}`, "    ```", "", "Done."].join("\n");
    const data = block(text);
    expect(data).toMatchObject({ code: SPEC, complete: true });
    expect(compile(data!.code).program).not.toBeNull();
  });

  it("finds a tab-indented fence", () => {
    expect(block(["\t```ui", `\t${SPEC}`, "\t```"].join("\n"))).toMatchObject({ code: SPEC, complete: true });
  });

  it("keeps the body's own indentation past the fence's", () => {
    const text = ["  ```ui", '  Card("a", [', '    Text("x")', "  ])", "  ```"].join("\n");
    expect(block(text)?.code).toBe('Card("a", [\n  Text("x")\n])');
  });

  it("finds a fence after CRLF line endings", () => {
    expect(block(`Hi\r\n\`\`\`ui\r\n${SPEC}\r\n\`\`\`\r\n`)).toMatchObject({ complete: true });
  });

  it("leaves other code blocks alone", () => {
    expect(splitTimelineMessage(["    ```ts", "    const x = 1;", "    ```"].join("\n"), "complete")).toBeUndefined();
  });
});
