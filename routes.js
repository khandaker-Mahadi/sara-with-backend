import { Router } from "express";
import {
  ApiError,
  generateReply,
  getAvailableModels,
  getDefaultProvider,
  getProviders,
} from "./ai.js";

export function createApiRouter({ chatRateLimiter } = {}) {
  const router = Router();

  router.get("/health", (_req, res) => {
    const defaultProvider = getDefaultProvider();
    const providers = getProviders();
    const configured = Boolean(
      providers.find((entry) => entry.id === defaultProvider)?.configured,
    );

    res.json({
      success: true,
      data: {
        status: "ok",
        service: "sara-backend",
        provider: defaultProvider,
        configured,
        providers: {
          deepseek: Boolean(
            providers.find((entry) => entry.id === "deepseek")?.configured,
          ),
          gemini: Boolean(
            providers.find((entry) => entry.id === "gemini")?.configured,
          ),
        },
        uptimeSeconds: Math.floor(process.uptime()),
        timestamp: new Date().toISOString(),
      },
    });
  });

  router.get("/models", (_req, res) => {
    res.json({
      success: true,
      data: {
        defaultProvider: getDefaultProvider(),
        defaultModel: "fast",
        models: getAvailableModels(),
        providers: getProviders(),
      },
    });
  });

  const chatHandlers = [];
  if (chatRateLimiter) {
    chatHandlers.push(chatRateLimiter);
  }

  chatHandlers.push(async (req, res, next) => {
    try {
      const body = req.body;
      if (!body || typeof body !== "object" || Array.isArray(body)) {
        throw new ApiError(
          "Request body must be a JSON object.",
          400,
          "INVALID_BODY",
        );
      }

      const data = await generateReply({
        message: body.message,
        history: body.history,
        model: body.model,
        tools: body.tools,
        provider: body.provider,
        regenerate: body.regenerate,
      });

      res.json({
        success: true,
        data,
      });
    } catch (error) {
      next(error);
    }
  });

  router.post("/chat", ...chatHandlers);

  return router;
}
