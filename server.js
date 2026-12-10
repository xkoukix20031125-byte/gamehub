
const express = require("express");
const path = require("path");
const crypto = require("crypto");
const { createClient } = require("@supabase/supabase-js");

const app = express();
const PORT = process.env.PORT || 3000;

const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SECRET_KEY
);

app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));

function adminAuth(req, res, next) {
  const password = process.env.ADMIN_PASSWORD;

  if (!password) {
    return res.status(503).json({
      error: "ADMIN_PASSWORD is not configured"
    });
  }

  const header = req.headers.authorization || "";
  const match = header.match(/^Basic\s+(.+)$/i);

  if (!match) {
    res.set("WWW-Authenticate", 'Basic realm="GAME HUB Admin"');
    return res.status(401).send("Authentication required");
  }

  let credentials;

  try {
    credentials = Buffer.from(match[1], "base64").toString("utf8");
  } catch {
    return res.status(401).send("Unauthorized");
  }

  const separator = credentials.indexOf(":");
  const username = credentials.slice(0, separator);
  const suppliedPassword = credentials.slice(separator + 1);

  const a = Buffer.from(suppliedPassword);
  const b = Buffer.from(password);

  if (
    separator < 0 ||
    username !== "admin" ||
    a.length !== b.length ||
    !crypto.timingSafeEqual(a, b)
  ) {
    return res.status(401).send("Unauthorized");
  }

  next();
}

function formatGame(game) {
  return {
    id: game.id,
    name: game.name,
    url: game.url,
    category: game.category,
    createdAt: game.created_at
  };
}

// ゲーム一覧
app.get("/api/games", async (req, res) => {
  const { data, error } = await supabase
    .from("games")
    .select("*")
    .order("created_at", { ascending: false });

  if (error) {
    return res.status(500).json({ error: error.message });
  }

  res.json(data.map(formatGame));
});

// ゲーム登録
app.post("/api/games", adminAuth, async (req, res) => {
  const { name, url, category } = req.body;

  if (
    typeof name !== "string" ||
    !name.trim() ||
    typeof url !== "string"
  ) {
    return res.status(400).json({ error: "Invalid input" });
  }

  let parsedUrl;

  try {
    parsedUrl = new URL(url);
  } catch {
    return res.status(400).json({ error: "Invalid URL" });
  }

  if (!["http:", "https:"].includes(parsedUrl.protocol)) {
    return res.status(400).json({ error: "Only HTTP(S) URLs allowed" });
  }

  const { data, error } = await supabase
    .from("games")
    .insert({
      name: name.trim(),
      url: parsedUrl.href,
      category: typeof category === "string"
        ? category.trim()
        : "その他"
    })
    .select()
    .single();

  if (error) {
    return res.status(500).json({ error: error.message });
  }

  res.status(201).json(formatGame(data));
});

// ゲーム編集
app.put("/api/games/:id", adminAuth, async (req, res) => {
  const { name, url, category } = req.body;

  if (
    typeof name !== "string" ||
    !name.trim() ||
    typeof url !== "string"
  ) {
    return res.status(400).json({ error: "Invalid input" });
  }

  let parsedUrl;

  try {
    parsedUrl = new URL(url);
  } catch {
    return res.status(400).json({ error: "Invalid URL" });
  }

  if (!["http:", "https:"].includes(parsedUrl.protocol)) {
    return res.status(400).json({ error: "Invalid protocol" });
  }

  const { data, error } = await supabase
    .from("games")
    .update({
      name: name.trim(),
      url: parsedUrl.href,
      category: typeof category === "string"
        ? category.trim()
        : "その他"
    })
    .eq("id", req.params.id)
    .select()
    .maybeSingle();

  if (error) {
    return res.status(500).json({ error: error.message });
  }

  if (!data) {
    return res.status(404).json({ error: "Game not found" });
  }

  res.json(formatGame(data));
});

// ゲーム削除
app.delete("/api/games/:id", adminAuth, async (req, res) => {
  const { data, error } = await supabase
    .from("games")
    .delete()
    .eq("id", req.params.id)
    .select("id");

  if (error) {
    return res.status(500).json({ error: error.message });
  }

  if (!data || data.length === 0) {
    return res.status(404).json({ error: "Game not found" });
  }

  res.json({ success: true });
});

// 管理画面
app.get("/admin", (req, res) => {
  res.sendFile(path.join(__dirname, "public", "admin.html"));
});

// トップページ
app.get("/", (req, res) => {
  res.sendFile(path.join(__dirname, "public", "index.html"));
});

app.listen(PORT, () => {
  console.log(`GAME HUB running on port ${PORT}`);
});
