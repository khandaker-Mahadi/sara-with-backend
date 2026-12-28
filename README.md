# Sara AI Backend

Minimal standalone Node.js + Express backend for **Sara AI**. Supports **DeepSeek via OpenCode** (OpenAI-compatible, default) alongside **Google Gemini** (`@google/genai`).

## Structure

```text
sara-backend/
├── src/
│   ├── server.js   # Express app, CORS, rate limiting, error handling
│   ├── ai.js       # Provider registry (DeepSeek + Gemini; extensible for OpenAI/Claude)
│   └── routes.js   # /api/health, /api/models, /api/chat
├── package.json
├── .env.example
├── .gitignore
└── README.md
```

## Deploy on Vercel

1. Push this folder's contents to a new GitHub repository (so `package.json` is at the repository root).
2. Import that repository in Vercel. Keep the Root Directory set to `./`.
3. Let Vercel detect the Express app automatically; no build command or output directory is required. The entry point is `src/server.js`.
4. In Vercel → Project → Settings → Environment Variables, add `DEEPSEEK_API_KEY` and set `DEFAULT_PROVIDER=deepseek`.
5. Set `ALLOWED_ORIGINS` to the exact origin of your GitHub Pages frontend, for example `https://YOUR-USERNAME.github.io` (replace the placeholder). Add any other frontend origins you actually use, separated by commas.
6. Redeploy, then test `https://YOUR-VERCEL-DOMAIN/api/health` and `https://YOUR-VERCEL-DOMAIN/api/models`.

Keep API keys only in Vercel Environment Variables (and in a local untracked `.env` file for development). Never commit real keys or put them in frontend JavaScript.

## 1. Install Dependencies

Requires Node.js 18+.

```bash
cd sara-backend
npm install
```

## 2. Configure Environment Variables

Copy `.env.example` to `.env` and add your API key(s):

```bash
cp .env.example .env
```

```env
PORT=3000
DEFAULT_PROVIDER=deepseek

# DeepSeek via OpenCode (default provider)
DEEPSEEK_API_KEY=your_opencode_api_key_here
DEEPSEEK_BASE_URL=https://opencode.ai/inference/openai/v1
DEEPSEEK_ENDPOINT_PATH=/chat/completions
DEEPSEEK_FAST_MODEL=deepseek-v4.1-flash-ultra-fast
DEEPSEEK_THINKING_MODEL=deepseek-v4.1-flash

# Google Gemini (also enabled)
GEMINI_API_KEY=your_gemini_api_key_here
DEFAULT_MODEL=gemini-2.5-flash
```

Optional settings in `.env`:

- `DEEPSEEK_REASONING_FIELD` — Leave unset if the model does not return a separate reasoning field (set to e.g. `reasoning_content` if it does).
- `THINKING_MODEL` — Gemini model used for **Sara Thinking (Gemini)** (defaults to `gemini-2.5-pro`).
- `ALLOWED_MODELS` — Comma-separated extra model IDs allowed in `POST /api/chat`.
- `ALLOWED_ORIGINS` — Comma-separated frontend origins allowed by CORS (defaults to `http://localhost:5173,http://127.0.0.1:5173,http://localhost:3000,http://127.0.0.1:3000`).
- `RATE_LIMIT_WINDOW_MS` — Rate limit window in ms (default `60000`).
- `RATE_LIMIT_MAX` — Max `POST /api/chat` requests per IP per window (default `30`).
- `TRUST_PROXY` — Set to `1` when deployed behind a single reverse proxy.

## 3. Start the Server

```bash
npm start
```

Or with auto-reload during development:

```bash
npm run dev
```

Server starts at `http://localhost:3000`.

## 4. API Endpoints

All responses use a consistent JSON format:

- Success: `{ "success": true, "data": { ... } }`
- Error: `{ "success": false, "error": { "code": "...", "message": "..." } }`

### `GET /api/health`

Checks server status and whether `DEEPSEEK_API_KEY` and `GEMINI_API_KEY` are configured.

```json
{
  "success": true,
  "data": {
    "status": "ok",
    "service": "sara-backend",
    "provider": "deepseek",
    "configured": true,
    "providers": {
      "deepseek": true,
      "gemini": false
    },
    "uptimeSeconds": 12,
    "timestamp": "2026-12-27T09:50:00.000Z"
  }
}
```

### `GET /api/models`

Returns available Sara AI model presets (`fast`, `thinking`) for both **DeepSeek** and **Gemini**, plus provider status.

### `POST /api/chat`

Sends a user message with optional conversation history, model choice, provider choice, and frontend tool toggles.

Request body:

```json
{
  "message": "Explain how rainbows form, simply",
  "history": [
    { "role": "user", "text": "Hi" },
    { "role": "sara", "text": "Hey. Good to see you." }
  ],
  "provider": "deepseek",
  "model": "fast",
  "tools": [],
  "regenerate": false
}
```

- `message` *(required)*: Non-empty string (max 16,000 characters).
- `history` *(optional)*: Array of up to 40 previous messages. Supports `role` values `user`, `sara`, `assistant`, or `model`, and reads `text` or `content`.
- `provider` *(optional)*: `"deepseek"` (default) or `"gemini"` (`openai` and `anthropic` return `501` until implemented).
- `model` *(optional)*: `"fast"` (default), `"thinking"`, or a configured model ID from `GET /api/models`. Passing a Gemini model ID (such as `"gemini-2.5-flash"`) automatically selects `gemini` if `provider` is omitted.
  - DeepSeek `fast`: `deepseek-v4.1-flash-ultra-fast`
  - DeepSeek `thinking`: `deepseek-v4.1-flash`
  - Gemini `fast`: `gemini-2.5-flash`
  - Gemini `thinking`: `gemini-2.5-pro`
- `tools` *(optional)*: Array containing any of:
  - `"think"` — Enables thinking summaries on Gemini (returns `data.thought`).
  - `"search"` — Enables Google Search grounding on Gemini (returns `data.sources`). On DeepSeek, returns a warning and answers without live web search.
  - `"image"` — Accepted without faking an image; returns a warning in `data.warnings` and answers in text.
- `regenerate` *(optional)*: Boolean; slightly increases sampling temperature for a fresher retry.

Response:

```json
{
  "success": true,
  "data": {
    "reply": "Sunlight looks white, but it's really every colour mixed together...",
    "model": "fast",
    "modelId": "deepseek-v4.1-flash-ultra-fast",
    "provider": "deepseek"
  }
}
```

## 5. Testing with Postman

1. **Health check**: `GET http://localhost:3000/api/health`
2. **List models**: `GET http://localhost:3000/api/models`
3. **Chat with DeepSeek (default)**:
   - `POST http://localhost:3000/api/chat`
   - Header: `Content-Type: application/json`
   - Body (raw JSON):
     ```json
     {
       "message": "Show me a tiny JavaScript function that reverses a string",
       "model": "fast",
       "history": []
     }
     ```
4. **Chat with DeepSeek Thinking**: set `"model": "thinking"` (`deepseek-v4.1-flash`).
5. **Switch to Gemini**: set `"provider": "gemini"` (with `"model": "fast"` or `"thinking"`).

## 6. Frontend Compatibility & Future Endpoints

This backend matches Sara AI's current frontend (`App.tsx`) message structure (`role: "user" | "sara"`, `text`, `thought`), model selector (`"fast" | "thinking"`), `RichText` formatting (`**bold**`, `` `code` ``, `• ` bullets), and regenerate action.

The following frontend features are **not yet backed by an endpoint** in this minimal version and should be added later if needed:

- **`POST /api/images`** — Required for the **Create image** tool toggle to return real generated images.
- **`POST /api/transcribe`** — Required for the **Voice input** (microphone) button to convert audio to text (or use browser Web Speech API on the frontend).
- **`POST /api/chat/stream`** — Optional SSE streaming endpoint to replace the frontend's local word-by-word typing animation with real token streaming.
- **`GET / POST / DELETE /api/sessions`** — Optional persistence endpoints if chat history and search should sync across reloads or devices (currently stored in frontend state only).
- **`POST /api/messages/:id/feedback`** — Optional endpoint to persist the **Like** button state.

## 7. Adding OpenAI or Claude Later

Install the provider's official SDK (or reuse `fetch` for OpenAI-compatible endpoints), add an async handler function in `src/ai.js`, register it inside `providers`, and enable it in `getProviders()` and `resolveProvider()`. Keep all API keys in `.env` on the server.
