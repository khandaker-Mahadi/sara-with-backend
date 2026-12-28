import { GoogleGenAI } from "@google/genai";

export const MAX_MESSAGE_LENGTH = 16000;
export const MAX_HISTORY_MESSAGES = 40;
export const ALLOWED_TOOLS = new Set(["think", "search", "image"]);

const FALLBACK_DEEPSEEK_BASE_URL = "https://opencode.ai/inference/openai/v1";
const FALLBACK_DEEPSEEK_ENDPOINT_PATH = "/chat/completions";
const FALLBACK_DEEPSEEK_FAST_MODEL = "deepseek-v4.1-flash-ultra-fast";
const FALLBACK_DEEPSEEK_THINKING_MODEL = "deepseek-v4.1-flash";

const FALLBACK_GEMINI_FAST_MODEL = "gemini-2.5-flash";
const FALLBACK_GEMINI_THINKING_MODEL = "gemini-2.5-pro";
const PROVIDER_TIMEOUT_MS = 60_000;

const SARA_SYSTEM_INSTRUCTION = [
  "You are Sara, a calm, warm, and clear AI assistant.",
  "Keep replies helpful, natural, and concise unless the user asks for depth.",
  "Format responses so they render cleanly in a lightweight rich-text view:",
  "- Use plain paragraphs separated by blank lines.",
  "- Use **bold** sparingly for emphasis.",
  "- Use `inline code` for short code snippets, commands, or expressions.",
  "- Use lines starting with '• ' for bullet points.",
  "- Avoid markdown headings (#), tables, or HTML tags.",
].join("\n");

export class ApiError extends Error {
  constructor(message, statusCode = 500, code = "INTERNAL_ERROR") {
    super(message);
    this.name = "ApiError";
    this.statusCode = statusCode;
    this.code = code;
  }
}

export function getDefaultProvider() {
  const raw = process.env.DEFAULT_PROVIDER?.trim().toLowerCase();
  if (raw === "gemini" || raw === "deepseek") {
    return raw;
  }
  return "deepseek";
}

function getModelConfig() {
  const deepseekFastModel =
    process.env.DEEPSEEK_FAST_MODEL?.trim() || FALLBACK_DEEPSEEK_FAST_MODEL;
  const deepseekThinkingModel =
    process.env.DEEPSEEK_THINKING_MODEL?.trim() ||
    FALLBACK_DEEPSEEK_THINKING_MODEL;
  const geminiFastModel =
    process.env.GEMINI_FAST_MODEL?.trim() ||
    process.env.DEFAULT_MODEL?.trim() ||
    FALLBACK_GEMINI_FAST_MODEL;
  const geminiThinkingModel =
    process.env.GEMINI_THINKING_MODEL?.trim() ||
    process.env.THINKING_MODEL?.trim() ||
    FALLBACK_GEMINI_THINKING_MODEL;
  const extraAllowed = (process.env.ALLOWED_MODELS || "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);

  return {
    deepseekFastModel,
    deepseekThinkingModel,
    geminiFastModel,
    geminiThinkingModel,
    extraAllowed,
  };
}

export function getAvailableModels() {
  const cfg = getModelConfig();
  const deepseekModels = [
    {
      id: "fast",
      name: "Sara Fast",
      description: "Quick, everyday answers",
      provider: "deepseek",
      modelId: cfg.deepseekFastModel,
      supportsThinking: false,
      supportsSearch: false,
    },
    {
      id: "thinking",
      name: "Sara Thinking",
      description: "Slower, reasons it through",
      provider: "deepseek",
      modelId: cfg.deepseekThinkingModel,
      supportsThinking: false,
      supportsSearch: false,
    },
  ];

  const geminiModels = [
    {
      id: "fast",
      name: "Sara Fast (Gemini)",
      description: "Quick, everyday answers via Gemini",
      provider: "gemini",
      modelId: cfg.geminiFastModel,
      supportsThinking: false,
      supportsSearch: true,
    },
    {
      id: "thinking",
      name: "Sara Thinking (Gemini)",
      description: "Slower, reasons it through via Gemini",
      provider: "gemini",
      modelId: cfg.geminiThinkingModel,
      supportsThinking: true,
      supportsSearch: true,
    },
  ];

  return getDefaultProvider() === "gemini"
    ? [...geminiModels, ...deepseekModels]
    : [...deepseekModels, ...geminiModels];
}

export function getProviders() {
  const defaultProvider = getDefaultProvider();
  return [
    {
      id: "deepseek",
      name: "DeepSeek (OpenCode)",
      enabled: true,
      default: defaultProvider === "deepseek",
      configured: Boolean(process.env.DEEPSEEK_API_KEY?.trim()),
    },
    {
      id: "gemini",
      name: "Google Gemini",
      enabled: true,
      default: defaultProvider === "gemini",
      configured: Boolean(process.env.GEMINI_API_KEY?.trim()),
    },
    {
      id: "openai",
      name: "OpenAI",
      enabled: false,
      default: false,
      configured: Boolean(process.env.OPENAI_API_KEY?.trim()),
    },
    {
      id: "anthropic",
      name: "Anthropic Claude",
      enabled: false,
      default: false,
      configured: Boolean(process.env.ANTHROPIC_API_KEY?.trim()),
    },
  ];
}

function resolveProvider(requestedProvider) {
  if (requestedProvider === undefined || requestedProvider === null || requestedProvider === "") {
    return getDefaultProvider();
  }

  if (typeof requestedProvider !== "string") {
    throw new ApiError(
      "Field 'provider' must be a string.",
      400,
      "UNSUPPORTED_PROVIDER",
    );
  }

  const normalized = requestedProvider.trim().toLowerCase();
  const providerId = normalized === "claude" ? "anthropic" : normalized;

  if (providerId === "openai" || providerId === "anthropic") {
    throw new ApiError(
      `Provider '${providerId}' is not enabled yet. Use 'deepseek' or 'gemini' for now.`,
      501,
      "PROVIDER_NOT_IMPLEMENTED",
    );
  }

  if (providerId !== "deepseek" && providerId !== "gemini") {
    throw new ApiError(
      `Unsupported provider '${providerId}'.`,
      400,
      "UNSUPPORTED_PROVIDER",
    );
  }

  return providerId;
}

function resolveModel(requestedModel, requestedProvider) {
  const models = getAvailableModels();
  const { extraAllowed } = getModelConfig();
  const hasExplicitProvider =
    requestedProvider !== undefined &&
    requestedProvider !== null &&
    String(requestedProvider).trim() !== "";
  const targetProvider = resolveProvider(requestedProvider);

  if (!requestedModel) {
    return (
      models.find((entry) => entry.provider === targetProvider && entry.id === "fast") ||
      models[0]
    );
  }

  if (typeof requestedModel !== "string") {
    throw new ApiError("Field 'model' must be a string.", 400, "INVALID_MODEL");
  }

  const trimmed = requestedModel.trim();

  // Match preset alias ("fast" / "thinking") inside the chosen provider.
  const aliasMatch = models.find(
    (entry) => entry.provider === targetProvider && entry.id === trimmed,
  );
  if (aliasMatch) {
    return aliasMatch;
  }

  // Match exact concrete modelId (and infer provider if caller omitted it).
  const idMatch = models.find(
    (entry) =>
      entry.modelId === trimmed &&
      (!hasExplicitProvider || entry.provider === targetProvider),
  );
  if (idMatch) {
    return idMatch;
  }

  if (extraAllowed.includes(trimmed)) {
    return {
      id: trimmed,
      name: trimmed,
      description: `Custom configured ${targetProvider} model`,
      provider: targetProvider,
      modelId: trimmed,
      supportsThinking: targetProvider === "gemini",
      supportsSearch: targetProvider === "gemini",
    };
  }

  throw new ApiError(
    `Model '${trimmed}' is not available for provider '${targetProvider}'. Check GET /api/models for supported values.`,
    400,
    "INVALID_MODEL",
  );
}

function normalizeRole(rawRole) {
  if (typeof rawRole !== "string") return null;
  const role = rawRole.trim().toLowerCase();
  if (role === "user") return "user";
  if (role === "sara" || role === "assistant" || role === "model") {
    return "model";
  }
  return null;
}

function normalizeHistory(rawHistory) {
  if (rawHistory === undefined || rawHistory === null) {
    return [];
  }

  if (!Array.isArray(rawHistory)) {
    throw new ApiError(
      "Field 'history' must be an array of messages.",
      400,
      "INVALID_HISTORY",
    );
  }

  const sliced = rawHistory.slice(-MAX_HISTORY_MESSAGES);
  const turns = [];

  for (const item of sliced) {
    if (!item || typeof item !== "object") {
      throw new ApiError(
        "Each history entry must be an object with 'role' and 'text'.",
        400,
        "INVALID_HISTORY",
      );
    }

    const role = normalizeRole(item.role);
    if (!role) {
      throw new ApiError(
        "History message 'role' must be one of: user, sara, assistant, model.",
        400,
        "INVALID_HISTORY",
      );
    }

    const rawText = item.text ?? item.content;
    if (typeof rawText !== "string") {
      throw new ApiError(
        "History message text must be a string.",
        400,
        "INVALID_HISTORY",
      );
    }

    const text = rawText.trim();
    if (!text) continue;

    if (text.length > MAX_MESSAGE_LENGTH) {
      throw new ApiError(
        `History message exceeds maximum length of ${MAX_MESSAGE_LENGTH} characters.`,
        400,
        "MESSAGE_TOO_LONG",
      );
    }

    const previous = turns[turns.length - 1];
    if (previous && previous.role === role) {
      previous.text += `\n\n${text}`;
    } else {
      turns.push({ role, text });
    }
  }

  while (turns.length > 0 && turns[0].role !== "user") {
    turns.shift();
  }

  return turns;
}

function normalizeTools(rawTools) {
  if (rawTools === undefined || rawTools === null) {
    return [];
  }

  if (!Array.isArray(rawTools)) {
    throw new ApiError(
      "Field 'tools' must be an array of tool IDs.",
      400,
      "INVALID_TOOLS",
    );
  }

  const unique = [];
  for (const tool of rawTools) {
    if (typeof tool !== "string") {
      throw new ApiError(
        "Each tool ID must be a string.",
        400,
        "INVALID_TOOLS",
      );
    }
    const id = tool.trim().toLowerCase();
    if (!ALLOWED_TOOLS.has(id)) {
      throw new ApiError(
        `Unsupported tool '${id}'. Allowed tools: think, search, image.`,
        400,
        "INVALID_TOOLS",
      );
    }
    if (!unique.includes(id)) {
      unique.push(id);
    }
  }

  return unique;
}

function extractSafeSources(candidate) {
  const chunks = candidate?.groundingMetadata?.groundingChunks;
  if (!Array.isArray(chunks)) return [];

  const seen = new Set();
  const sources = [];

  for (const chunk of chunks) {
    const uri = chunk?.web?.uri;
    if (typeof uri !== "string" || seen.has(uri)) continue;

    try {
      const parsed = new URL(uri);
      if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
        continue;
      }
      seen.add(uri);
      sources.push({
        title:
          typeof chunk?.web?.title === "string" && chunk.web.title.trim()
            ? chunk.web.title.trim()
            : parsed.hostname,
        url: parsed.toString(),
      });
    } catch {
      // Ignore malformed URLs from provider metadata.
    }
  }

  return sources;
}

function extractTextAndThought(response) {
  const candidate = response?.candidates?.[0];
  const parts = candidate?.content?.parts;

  let reply = "";
  let thought = "";

  if (Array.isArray(parts)) {
    for (const part of parts) {
      if (typeof part?.text !== "string") continue;
      if (part.thought === true) {
        thought += part.text;
      } else {
        reply += part.text;
      }
    }
  }

  if (!reply && typeof response?.text === "string") {
    reply = response.text;
  }

  return {
    reply: reply.trim(),
    thought: thought.trim(),
    sources: extractSafeSources(candidate),
  };
}

function extractOpenAiContent(content) {
  if (typeof content === "string") {
    return content.trim();
  }
  if (Array.isArray(content)) {
    return content
      .map((part) => (part && typeof part.text === "string" ? part.text : ""))
      .join("")
      .trim();
  }
  return "";
}

function buildDeepSeekUrl() {
  const base =
    process.env.DEEPSEEK_BASE_URL?.trim() || FALLBACK_DEEPSEEK_BASE_URL;
  const path =
    process.env.DEEPSEEK_ENDPOINT_PATH?.trim() ||
    FALLBACK_DEEPSEEK_ENDPOINT_PATH;

  let parsedBase;
  try {
    parsedBase = new URL(base);
  } catch {
    throw new ApiError(
      "Invalid DEEPSEEK_BASE_URL configuration on the server.",
      500,
      "INVALID_PROVIDER_CONFIG",
    );
  }

  if (parsedBase.protocol !== "https:" && parsedBase.protocol !== "http:") {
    throw new ApiError(
      "DEEPSEEK_BASE_URL must use http or https.",
      500,
      "INVALID_PROVIDER_CONFIG",
    );
  }

  const normalizedBase = base.replace(/\/+$/, "");
  const normalizedPath = path.replace(/^\/+/, "");
  return `${normalizedBase}/${normalizedPath}`;
}

function buildSystemInstruction({ hasImageTool, unsupportedSearch }) {
  const notes = [SARA_SYSTEM_INSTRUCTION];
  if (hasImageTool) {
    notes.push(
      "Note: Direct image generation is not enabled on this endpoint yet. If the user asks to create an image, be upfront that you can only describe or prompt it in text for now.",
    );
  }
  if (unsupportedSearch) {
    notes.push(
      "Note: Live web search is not enabled on the current provider. Be upfront if you cannot verify live or real-time facts.",
    );
  }
  return notes.join("\n\n");
}

function mapProviderError(error, keyEnvName = "GEMINI_API_KEY") {
  if (error instanceof ApiError) {
    return error;
  }

  if (error?.name === "TimeoutError" || error?.name === "AbortError") {
    return new ApiError(
      "AI provider request timed out. Please try again.",
      504,
      "PROVIDER_TIMEOUT",
    );
  }

  const status = error?.status ?? error?.statusCode;
  const message = String(error?.message || "").toLowerCase();

  if (status === 429 || message.includes("quota") || message.includes("rate")) {
    return new ApiError(
      "AI provider rate limit or quota reached. Please try again shortly.",
      429,
      "PROVIDER_RATE_LIMITED",
    );
  }

  if (
    status === 401 ||
    status === 403 ||
    message.includes("api key") ||
    message.includes("unauthorized") ||
    message.includes("permission denied")
  ) {
    return new ApiError(
      `AI provider authentication failed. Check ${keyEnvName} on the server.`,
      502,
      "PROVIDER_AUTH_ERROR",
    );
  }

  if (status === 400 || status === 404 || message.includes("model not found")) {
    return new ApiError(
      "AI provider rejected the request or model configuration.",
      502,
      "PROVIDER_BAD_REQUEST",
    );
  }

  return new ApiError(
    "Unable to generate a response right now. Please try again.",
    502,
    "PROVIDER_ERROR",
  );
}

async function runDeepSeekProvider({
  modelId,
  turns,
  useSearch,
  hasImageTool,
  regenerate,
}) {
  const apiKey = process.env.DEEPSEEK_API_KEY?.trim();
  if (!apiKey) {
    throw new ApiError(
      "DEEPSEEK_API_KEY is not configured on the server.",
      503,
      "MISSING_API_KEY",
    );
  }

  const url = buildDeepSeekUrl();
  const systemInstruction = buildSystemInstruction({
    hasImageTool,
    unsupportedSearch: useSearch,
  });

  const messages = [
    { role: "system", content: systemInstruction },
    ...turns.map((turn) => ({
      role: turn.role === "model" ? "assistant" : "user",
      content: turn.text,
    })),
  ];

  let response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: modelId,
        messages,
        temperature: regenerate ? 0.95 : 0.75,
      }),
      signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS),
    });
  } catch (error) {
    throw mapProviderError(error, "DEEPSEEK_API_KEY");
  }

  if (!response.ok) {
    throw mapProviderError(
      { status: response.status, message: response.statusText },
      "DEEPSEEK_API_KEY",
    );
  }

  let payload;
  try {
    payload = await response.json();
  } catch {
    throw new ApiError(
      "AI provider returned an invalid JSON response.",
      502,
      "PROVIDER_ERROR",
    );
  }

  const messageObj = payload?.choices?.[0]?.message;
  const reply = extractOpenAiContent(messageObj?.content);
  if (!reply) {
    throw new ApiError(
      "The AI model returned an empty response. Please try rephrasing.",
      502,
      "EMPTY_RESPONSE",
    );
  }

  const reasoningField = process.env.DEEPSEEK_REASONING_FIELD?.trim();
  const rawThought =
    reasoningField &&
    messageObj &&
    typeof messageObj[reasoningField] === "string"
      ? messageObj[reasoningField].trim()
      : "";

  return {
    reply,
    thought: rawThought,
    sources: [],
  };
}

async function runGeminiProvider({
  modelId,
  turns,
  useThinking,
  useSearch,
  hasImageTool,
  regenerate,
}) {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new ApiError(
      "GEMINI_API_KEY is not configured on the server.",
      503,
      "MISSING_API_KEY",
    );
  }

  const ai = new GoogleGenAI({ apiKey });
  const contents = turns.map((turn) => ({
    role: turn.role,
    parts: [{ text: turn.text }],
  }));

  const config = {
    systemInstruction: buildSystemInstruction({
      hasImageTool,
      unsupportedSearch: false,
    }),
    temperature: regenerate ? 0.95 : 0.75,
  };

  if (useThinking) {
    config.thinkingConfig = { includeThoughts: true };
  }

  if (useSearch) {
    config.tools = [{ googleSearch: {} }];
  }

  try {
    const response = await ai.models.generateContent({
      model: modelId,
      contents,
      config,
    });

    const parsed = extractTextAndThought(response);
    if (!parsed.reply) {
      throw new ApiError(
        "The AI model returned an empty response. Please try rephrasing.",
        502,
        "EMPTY_RESPONSE",
      );
    }

    return parsed;
  } catch (error) {
    throw mapProviderError(error, "GEMINI_API_KEY");
  }
}

// Add future provider implementations here (e.g. openai, anthropic).
const providers = {
  deepseek: runDeepSeekProvider,
  gemini: runGeminiProvider,
};

export async function generateReply({
  message,
  history,
  model,
  tools,
  provider,
  regenerate = false,
}) {
  if (typeof message !== "string" || !message.trim()) {
    throw new ApiError(
      "Field 'message' is required and must be a non-empty string.",
      400,
      "INVALID_MESSAGE",
    );
  }

  const trimmedMessage = message.trim();
  if (trimmedMessage.length > MAX_MESSAGE_LENGTH) {
    throw new ApiError(
      `Field 'message' exceeds maximum length of ${MAX_MESSAGE_LENGTH} characters.`,
      400,
      "MESSAGE_TOO_LONG",
    );
  }

  if (regenerate !== undefined && typeof regenerate !== "boolean") {
    throw new ApiError(
      "Field 'regenerate' must be a boolean.",
      400,
      "INVALID_INPUT",
    );
  }

  const selectedModel = resolveModel(model, provider);
  const providerId = selectedModel.provider;
  const normalizedTools = normalizeTools(tools);
  const turns = normalizeHistory(history);

  const lastTurn = turns[turns.length - 1];
  if (lastTurn && lastTurn.role === "user") {
    lastTurn.text += `\n\n${trimmedMessage}`;
  } else {
    turns.push({ role: "user", text: trimmedMessage });
  }

  const useThinking =
    selectedModel.supportsThinking ||
    (providerId === "gemini" && normalizedTools.includes("think"));
  const useSearch = normalizedTools.includes("search");
  const hasImageTool = normalizedTools.includes("image");

  const runProvider = providers[providerId];
  const result = await runProvider({
    modelId: selectedModel.modelId,
    turns,
    useThinking,
    useSearch,
    hasImageTool,
    regenerate,
  });

  const data = {
    reply: result.reply,
    model: selectedModel.id,
    modelId: selectedModel.modelId,
    provider: providerId,
  };

  if (result.thought) {
    data.thought = result.thought;
  }

  if (result.sources.length > 0) {
    data.sources = result.sources;
  }

  const warnings = [];
  if (hasImageTool) {
    warnings.push(
      "Image generation is not supported on POST /api/chat yet. See README for the planned POST /api/images endpoint.",
    );
  }
  if (useSearch && !selectedModel.supportsSearch) {
    warnings.push(
      "Web search grounding is only enabled on provider 'gemini'. Answered without live web search.",
    );
  }
  if (warnings.length > 0) {
    data.warnings = warnings;
  }

  return data;
}
