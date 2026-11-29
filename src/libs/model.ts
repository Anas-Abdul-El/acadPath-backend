import OpenAI from "openai";
import type {
  ChatCompletionMessageParam,
  ChatCompletionTool,
} from "openai/resources/chat/completions";
import { GoogleGenAI } from "@google/genai";
import { config } from "dotenv";
import { z } from "zod";
import logger from "../config/logger.js";

config();

const client = new OpenAI({
  baseURL: "https://openrouter.ai/api/v1",
  apiKey: process.env.OPENROUTER_KEY,
  // timeout: aiConfig.timeoutMs,
  // maxRetries: aiConfig.maxRetries,
});

export const aiMessage = async (
  prompt: string,
  content: string,
  { webSearch = true }: { webSearch?: boolean } = {},
): Promise<string | null> => {
  const response = await client.chat.completions.create({
    model: "nvidia/nemotron-3-ultra-550b-a55b:free",
    messages: [
      { role: "system", content: prompt },
      {
        role: "user",
        content,
      },
    ],
    ...(webSearch && {
      tools: [
        {
          type: "openrouter:web_search",
          parameters: {
            engine: "exa",
            max_results: 5,
          },
        } as any,
      ],
    }),
  });

  return response.choices[0]?.message.content ?? null;
};

export async function* aiStream(
  prompt: string,
  messages: { role: "user" | "assistant"; content: string }[],
  signal: AbortSignal,
): AsyncGenerator<string> {
  const stream = await client.chat.completions.create(
    {
      model: "nvidia/nemotron-3-ultra-550b-a55b:free",
      messages: [{ role: "system", content: prompt }, ...messages],
      stream: true,
    },
    { signal },
  );

  for await (const chunk of stream) {
    const text = chunk.choices[0]?.delta.content;
    if (text) yield text;
  }
}

/** A function the model may call. `run` receives the arguments already validated by `parameters`. */
export interface AgentTool<Args extends z.ZodObject = z.ZodObject> {
  name: string;
  description: string;
  parameters: Args;
  run: (args: z.infer<Args>) => Promise<unknown>;
}

export const defineTool = <Args extends z.ZodObject>(tool: AgentTool<Args>) =>
  tool as unknown as AgentTool;

export type AgentEvent =
  | { type: "text"; text: string }
  | { type: "tool"; name: string };

const runTool = async (tool: AgentTool | undefined, rawArgs: string) => {
  if (!tool) return { error: "Unknown tool" };

  let json: unknown;
  try {
    json = rawArgs.trim() ? JSON.parse(rawArgs) : {};
  } catch {
    return { error: "Arguments must be valid JSON" };
  }
  const args = tool.parameters.safeParse(json);
  if (!args.success) return { error: z.prettifyError(args.error) };

  try {
    return await tool.run(args.data);
  } catch (error) {
    logger.error(`Advisor tool ${tool.name} failed`, error);
    return { error: "This lookup failed. Answer without it." };
  }
};

/**
 * Streams a reply while letting the model call `tools`. Each round streams the model's
 * text; when it asks for tools instead, they run and their results go back to it.
 * After `maxRounds` tool rounds the model must answer with what it has.
 */
export async function* aiAgentStream(
  prompt: string,
  messages: { role: "user" | "assistant"; content: string }[],
  tools: AgentTool[],
  signal: AbortSignal,
  { maxRounds = 5, webSearch = false }: { maxRounds?: number; webSearch?: boolean } = {},
): AsyncGenerator<AgentEvent> {
  const toolDefs: ChatCompletionTool[] = tools.map((tool) => ({
    type: "function",
    function: {
      name: tool.name,
      description: tool.description,
      parameters: z.toJSONSchema(tool.parameters) as Record<string, unknown>,
    },
  }));
  // OpenRouter's server-side web search: it runs on OpenRouter's side, and the
  // model gets the results back within the same response.
  if (webSearch)
    toolDefs.push({
      type: "openrouter:web_search",
      parameters: { engine: "exa", max_results: 5 },
    } as unknown as ChatCompletionTool);
  const toolsByName = new Map(tools.map((tool) => [tool.name, tool]));
  const history: ChatCompletionMessageParam[] = [
    { role: "system", content: prompt },
    ...messages,
  ];
  let wroteText = false;

  for (let round = 0; ; round++) {
    const stream = await client.chat.completions.create(
      {
        model: "nvidia/nemotron-3-ultra-550b-a55b:free",
        messages: history,
        tools: toolDefs,
        tool_choice: round < maxRounds ? "auto" : "none",
        stream: true,
      },
      { signal },
    );

    let content = "";
    const calls: { id: string; name: string; args: string }[] = [];

    for await (const chunk of stream) {
      const delta = chunk.choices[0]?.delta;
      if (!delta) continue;

      if (delta.content) {
        // Text from an earlier round ("Let me check…") gets a break before the next part.
        const text = !content && wroteText ? `\n\n${delta.content}` : delta.content;
        content += delta.content;
        wroteText = true;
        yield { type: "text", text };
      }

      for (const part of delta.tool_calls ?? []) {
        const call = (calls[part.index] ??= { id: "", name: "", args: "" });
        if (part.id) call.id = part.id;
        if (part.function?.name) call.name = part.function.name;
        if (part.function?.arguments) call.args += part.function.arguments;
      }
    }

    const toolCalls = calls.filter((call) => call?.name);
    if (toolCalls.length === 0) return;

    history.push({
      role: "assistant",
      content: content || null,
      tool_calls: toolCalls.map((call, i) => ({
        id: call.id || `call_${round}_${i}`,
        type: "function",
        function: { name: call.name, arguments: call.args || "{}" },
      })),
    });

    for (const [i, call] of toolCalls.entries()) {
      yield { type: "tool", name: call.name };
      const result = await runTool(toolsByName.get(call.name), call.args);
      history.push({
        role: "tool",
        tool_call_id: call.id || `call_${round}_${i}`,
        content: JSON.stringify(result),
      });
    }
  }
}

const gemini = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY!,
});

export const geminiMessage = async (
  prompt: string,
  content: string,
  files: { buffer: Buffer; mimeType: string }[],
): Promise<string | null> => {
  const response = await gemini.models.generateContent({
    model: "gemini-3.8-flash",
    contents: [
      { text: content },
      ...files.map(({ buffer, mimeType }) => ({
        inlineData: { data: buffer.toString("base64"), mimeType },
      })),
    ],
    config: {
      systemInstruction: prompt,
      responseMimeType: "application/json",
    },
  });

  return response.text ?? null;
};

export const parseAiJson = (reply: string | null): unknown => {
  try {
    return JSON.parse(reply?.replace(/^```(?:json)?|```$/g, "").trim() ?? "");
  } catch {
    return null;
  }
};
