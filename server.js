
const express = require("express");
const fs = require("fs");
const path = require("path");

const app = express();
const PORT = process.env.PORT || 3000;

const DATA_DIR = path.join(__dirname, "data");
const DATA_FILE = path.join(DATA_DIR, "games.json");

app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));

if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

if (!fs.existsSync(DATA_FILE)) {
  fs.writeFileSync(DATA_FILE, "[]");
}

function getGames() {
  return JSON.parse(fs.readFileSync(DATA_FILE, "utf8"));
}

function saveGames(games) {
  fs.writeFileSync(DATA_FILE, JSON.stringify(games, null, 2));
}

// 管理画面の認証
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

  if (
    separator < 0 ||
    username !== "admin" ||
    suppliedPassword.length !== password.length ||
    !require("crypto").timingSafeEqual(
      Buffer.from(suppliedPassword),
      Buffer.from(password)
    )
  ) {
    return res.status(401).send("Unauthorized");
  }

  next();
}

// ゲーム一覧
app.get("/api/games", (req, res) => {
  res.json(getGames());
});

// ゲーム登録
app.post("/api/games", adminAuth, (req, res) => {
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

  const games = getGames();

  const game = {
    id: require("crypto").randomUUID(),
    name: name.trim(),
    url: parsedUrl.href,
    category: typeof category === "string" ? category.trim() : "その他",
    createdAt: new Date().toISOString()
  };

  games.push(game);
  saveGames(games);

  res.status(201).json(game);
});

// ゲーム編集
app.put("/api/games/:id", adminAuth, (req, res) => {
  const games = getGames();
  const index = games.findIndex(g => g.id === req.params.id);

  if (index === -1) {
    return res.status(404).json({ error: "Game not found" });
  }

  const { name, url, category } = req.body;

  if (typeof name !== "string" || !name.trim() ||
      typeof url !== "string") {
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

  games[index] = {
    ...games[index],
    name: name.trim(),
    url: parsedUrl.href,
    category: typeof category === "string"
      ? category.trim()
      : games[index].category
  };

  saveGames(games);
  res.json(games[index]);
});

// ゲーム削除
app.delete("/api/games/:id", adminAuth, (req, res) => {
  const games = getGames();
  const filtered = games.filter(g => g.id !== req.params.id);

  if (filtered.length === games.length) {
    return res.status(404).json({ error: "Game not found" });
  }

  saveGames(filtered);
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

