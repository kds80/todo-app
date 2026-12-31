/*
  POST /api/categorize

  The browser sends a todo's text. This function asks Gemini for one of the
  eight household categories and returns { category: "Shopping" }.

  The Gemini key lives only on the server, in the GEMINI_API_KEY environment
  variable. It is never sent to the browser and never written to logs.

  The caller must send a signed-in Supabase access token:
    Authorization: Bearer <access_token>
  The function checks that token with Supabase before calling Gemini.
*/

const SUPABASE_URL = "https://uglyzccdwnuyvsqeiith.supabase.co";
// Publishable key: safe to put in server code. It cannot bypass row security.
const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_d2GbZfLm0VCPEdy42LBxsA_6P0Pk8qN";

const CATEGORIES = [
  "Work",
  "Personal",
  "Shopping",
  "Health",
  "Home",
  "Finance",
  "Errands",
  "Other",
];

// Matches the todos.text check in the database.
const MAX_TEXT_LENGTH = 2000;
const GEMINI_TIMEOUT_MS = 5000;
const GEMINI_MODEL = "gemini-3.5-flash-lite";

// Best-effort guard. Serverless instances do not share this map, so it is
// a speed bump rather than a hard global quota.
const RATE_WINDOW_MS = 60 * 1000;
const RATE_MAX = 30;
const rateHits = new Map();

module.exports = async function categorize(req, res) {
  if (req.method !== "POST") {
    sendJson(res, 405, { error: "Use POST." });
    return;
  }

  const token = readBearerToken(req);
  if (!token) {
    sendJson(res, 401, { error: "Sign in required." });
    return;
  }

  const user = await verifySupabaseUser(token);
  if (!user) {
    sendJson(res, 401, { error: "Sign in required." });
    return;
  }

  if (isRateLimited(user.id)) {
    sendJson(res, 429, { error: "Too many category requests. Try again in a minute." });
    return;
  }

  const text = readTodoText(req);
  if (text.error) {
    sendJson(res, 400, { error: text.error });
    return;
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    sendJson(res, 500, { error: "GEMINI_API_KEY is not set on this deployment." });
    return;
  }

  try {
    const category = await askGemini(text.value, apiKey);
    sendJson(res, 200, { category: category });
  } catch (error) {
    // Log a short reason for Vercel logs. Never log the key or the raw token.
    console.error("categorize failed:", error && error.code ? error.code : "unknown");
    const status = error && error.status ? error.status : 502;
    const message =
      error && error.publicMessage
        ? error.publicMessage
        : "Could not categorize this todo.";
    sendJson(res, status, { error: message });
  }
};

function sendJson(res, status, body) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.end(JSON.stringify(body));
}

function readBearerToken(req) {
  const header = req.headers.authorization || req.headers.Authorization || "";
  const match = /^Bearer\s+(\S+)$/i.exec(header);
  return match ? match[1] : "";
}

// Ask Supabase Auth who this access token belongs to.
async function verifySupabaseUser(token) {
  const response = await fetch(SUPABASE_URL + "/auth/v1/user", {
    method: "GET",
    headers: {
      Authorization: "Bearer " + token,
      apikey: SUPABASE_PUBLISHABLE_KEY,
    },
  });

  if (!response.ok) {
    return null;
  }

  const user = await response.json();
  if (!user || typeof user.id !== "string") {
    return null;
  }
  return user;
}

function readTodoText(req) {
  const body = req.body;
  let text = "";

  if (body && typeof body === "object" && typeof body.text === "string") {
    text = body.text;
  } else if (typeof body === "string") {
    try {
      const parsed = JSON.parse(body);
      if (parsed && typeof parsed.text === "string") {
        text = parsed.text;
      }
    } catch (error) {
      return { error: "Send JSON with a text field." };
    }
  }

  text = text.trim();
  if (text === "") {
    return { error: "Todo text is required." };
  }
  if (text.length > MAX_TEXT_LENGTH) {
    return { error: "Todo text is too long." };
  }
  return { value: text };
}

function isRateLimited(userId) {
  const now = Date.now();
  const recent = (rateHits.get(userId) || []).filter(function (stamp) {
    return now - stamp < RATE_WINDOW_MS;
  });
  if (recent.length >= RATE_MAX) {
    rateHits.set(userId, recent);
    return true;
  }
  recent.push(now);
  rateHits.set(userId, recent);
  return false;
}

async function askGemini(text, apiKey) {
  const controller = new AbortController();
  const timer = setTimeout(function () {
    controller.abort();
  }, GEMINI_TIMEOUT_MS);

  const prompt =
    "Classify this household todo into exactly one category.\n" +
    "Categories: " +
    CATEGORIES.join(", ") +
    ".\n" +
    "Todo: " +
    text;

  let response;
  try {
    response = await fetch(
      "https://generativelanguage.googleapis.com/v1beta/models/" +
        GEMINI_MODEL +
        ":generateContent",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          // Works for both classic AIza keys and newer AQ. authorization keys.
          "x-goog-api-key": apiKey,
        },
        body: JSON.stringify({
          contents: [{ role: "user", parts: [{ text: prompt }] }],
          generationConfig: {
            responseMimeType: "application/json",
            responseJsonSchema: {
              type: "object",
              properties: {
                category: {
                  type: "string",
                  enum: CATEGORIES,
                },
              },
              required: ["category"],
            },
          },
        }),
        signal: controller.signal,
      }
    );
  } catch (error) {
    const wrapped = new Error("gemini request failed");
    wrapped.code = error && error.name === "AbortError" ? "timeout" : "network";
    wrapped.status = 504;
    wrapped.publicMessage = "Category lookup timed out.";
    throw wrapped;
  } finally {
    clearTimeout(timer);
  }

  if (response.status === 401 || response.status === 403) {
    const wrapped = new Error("gemini auth rejected");
    wrapped.code = "gemini_auth";
    wrapped.status = 502;
    wrapped.publicMessage =
      "Gemini rejected the API key. Check GEMINI_API_KEY in the Vercel project settings.";
    throw wrapped;
  }

  if (!response.ok) {
    const wrapped = new Error("gemini http " + response.status);
    wrapped.code = "gemini_http";
    wrapped.status = 502;
    wrapped.publicMessage = "Gemini could not categorize this todo.";
    throw wrapped;
  }

  const payload = await response.json();
  const category = readCategoryFromGemini(payload);
  if (!category) {
    const wrapped = new Error("gemini bad payload");
    wrapped.code = "gemini_payload";
    wrapped.status = 502;
    wrapped.publicMessage = "Gemini returned a category this app does not use.";
    throw wrapped;
  }
  return category;
}

function readCategoryFromGemini(payload) {
  const parts =
    payload &&
    payload.candidates &&
    payload.candidates[0] &&
    payload.candidates[0].content &&
    payload.candidates[0].content.parts;
  if (!parts || !parts[0] || typeof parts[0].text !== "string") {
    return null;
  }

  let parsed;
  try {
    parsed = JSON.parse(parts[0].text);
  } catch (error) {
    return null;
  }

  if (!parsed || typeof parsed.category !== "string") {
    return null;
  }
  if (CATEGORIES.indexOf(parsed.category) === -1) {
    return null;
  }
  return parsed.category;
}
