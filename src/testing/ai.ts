/** Stands in for Workers AI, so that tests are free and repeatable. */
import type { TextModel } from "../assistant.ts";

/** A scripted reply: pieces of text, or tools to call. */
export type Script = string[] | { name: string; args: object }[];

/** Returns a model that gives scripted replies in the format of Workers AI, and records what it was sent. */
export function fakeAi(...scripts: (Script | Error)[]) {
  // biome-ignore lint/suspicious/noExplicitAny: tests look into the recorded input freely
  const inputs: any[] = [];
  const ai: TextModel = {
    async run(_model, input) {
      inputs.push(structuredClone(input));
      const script = scripts.shift() ?? ["(no more replies)"];
      if (script instanceof Error) throw script;
      const deltas = script.flatMap((part: Script[number], index): object[] => {
        if (typeof part === "string") return [{ content: part }];
        const json = JSON.stringify(part.args);
        const call = (fields: object) => ({ tool_calls: [{ index, ...fields }] });
        return [
          call({ id: `call-${index}`, type: "function", function: { name: part.name } }),
          call({ function: { arguments: json.slice(0, 3) } }),
          call({ function: { arguments: json.slice(3) } }),
        ];
      });
      const lines = [
        ...deltas.map((delta) => ({ choices: [{ index: 0, delta }], usage: { neurons: 1 } })),
        { response: "", usage: { neurons: 7 } },
      ];
      const text = `${lines.map((line) => `data: ${JSON.stringify(line)}\n\n`).join("")}data: [DONE]\n\n`;
      const bytes = new TextEncoder().encode(text);
      // Cut at an awkward place, as a network might
      return new ReadableStream({
        start(controller) {
          controller.enqueue(bytes.slice(0, 25));
          controller.enqueue(bytes.slice(25));
          controller.close();
        },
      });
    },
  };
  return { ai, inputs };
}
