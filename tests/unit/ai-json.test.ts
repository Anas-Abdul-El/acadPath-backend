import { z } from "zod";
import { mockModule } from "../helpers/mock-module.js";

const { parseAiJson } = await import("../../src/libs/model.js");

// Only the network call is replaced; no test ever reaches a real AI provider.
const aiMessage = import.meta.jest.fn<Promise<string | null>, unknown[]>();
mockModule("libs/model.js", { aiMessage, parseAiJson });
const { askAiForJson } = await import("../../src/services/shared/ai.js");

const schema = z.object({ code: z.string(), credits: z.number() });
const ask = () => askAiForJson("prompt", {}, schema, "AI returned invalid data");

describe("askAiForJson", () => {
  beforeEach(() => void aiMessage.mockReset());

  it("reads plain JSON and JSON in a code fence", async () => {
    const data = { code: "CS101", credits: 3 };
    aiMessage.mockResolvedValueOnce(JSON.stringify(data));
    await expect(ask()).resolves.toEqual(data);
    aiMessage.mockResolvedValueOnce(`\`\`\`json\n${JSON.stringify(data)}\n\`\`\``);
    await expect(ask()).resolves.toEqual(data);
  });

  it.each([
    ["malformed JSON", '{"code": "CS101"'],
    ["a missing field", '{"code": "CS101"}'],
    ["a wrong type", '{"code": "CS101", "credits": "three"}'],
    ["an empty reply", null],
  ])("answers 502 for %s instead of guessing", async (_, reply) => {
    aiMessage.mockResolvedValueOnce(reply);
    await expect(ask()).rejects.toMatchObject({ statusCode: 502, message: "AI returned invalid data" });
  });

  it("hides the provider's own error message", async () => {
    aiMessage.mockRejectedValueOnce(new Error("key sk-secret rejected"));
    await expect(ask()).rejects.toMatchObject({
      statusCode: 502,
      message: "The AI provider failed, try again later",
    });
  });
});
