
const express = require("express");
const path = require("path");
const crypto = require("crypto");
const multer = require("multer");
const AdmZip = require("adm-zip");
const { createClient } = require("@supabase/supabase-js");

const app = express();
const PORT = process.env.PORT || 3000;

const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SECRET_KEY
);

const BUCKET = "game-files";
const MAX_ZIP_SIZE = 50 * 1024 * 1024;
const MAX_TOTAL_SIZE = 100 * 1024 * 1024;
const MAX_FILES = 300;

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_ZIP_SIZE
  },
  fileFilter: (req, file, cb) => {
    if (!file.originalname.toLowerCase().endsWith(".zip")) {
      return cb(new Error("ZIP files only"));
    }
    cb(null, true);
  }
});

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
    gameType: game.game_type || "url",
    storagePath: game.storage_path || null,
    createdAt: game.created_at
  };
}

function getContentType(filename) {
  const ext = path.extname(filename).toLowerCase();

  const types = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".json": "application/json",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".gif": "image/gif",
    ".svg": "image/svg+xml",
    ".webp": "image/webp",
    ".ico": "image/x-icon",
    ".mp3": "audio/mpeg",
    ".ogg": "audio/ogg",
    ".wav": "audio/wav",
    ".mp4": "video/mp4",
    ".webm": "video/webm",
    ".wasm": "application/wasm",
    ".woff": "font/woff",
    ".woff2": "font/woff2",
    ".ttf": "font/ttf"
  };

  return types[ext] || "application/octet-stream";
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

// URLゲーム登録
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
        : "その他",
      game_type: "url"
    })
    .select()
    .single();

  if (error) {
    return res.status(500).json({ error: error.message });
  }

  res.status(201).json(formatGame(data));
});

// ZIPゲームアップロード
app.post(
  "/api/games/upload",
  adminAuth,
  upload.single("file"),
  async (req, res) => {
    const { name, category } = req.body;

    if (!req.file) {
      return res.status(400).json({ error: "ZIP file is required" });
    }

    if (typeof name !== "string" || !name.trim()) {
      return res.status(400).json({ error: "Game name is required" });
    }

    let zip;

    try {
      zip = new AdmZip(req.file.buffer);
    } catch {
      return res.status(400).json({ error: "Invalid ZIP file" });
    }

    const entries = zip.getEntries();
    const files = [];
    let totalSize = 0;
    let hasIndex = false;

    if (entries.length > MAX_FILES) {
      return res.status(400).json({ error: "Too many files in ZIP" });
    }

    for (const entry of entries) {
      if (entry.isDirectory) continue;

      const filename = entry.entryName.replace(/\\/g, "/");
      const parts = filename.split("/");

      if (
        filename.startsWith("/") ||
        /^[a-zA-Z]:/.test(filename) ||
        parts.some(part => part === ".." || part === "")
      ) {
        return res.status(400).json({ error: "Unsafe ZIP path" });
      }

      const size = Number(entry.header.size);

      if (!Number.isFinite(size) || size < 0) {
        return res.status(400).json({ error: "Invalid ZIP entry" });
      }

      totalSize += size;

      if (totalSize > MAX_TOTAL_SIZE) {
        return res.status(400).json({
          error: "Uncompressed ZIP size exceeds 100MB"
        });
      }

      if (filename === "index.html") {
        hasIndex = true;
      }

      files.push(entry);
    }

    if (!hasIndex) {
      return res.status(400).json({
        error: "ZIP must contain index.html at its root"
      });
    }

    const gameId = crypto.randomUUID();
    const uploadedPaths = [];

    try {
      for (const entry of files) {
        const filename = entry.entryName.replace(/\\/g, "/");
        const objectPath = `${gameId}/${filename}`;

        const buffer = entry.getData();

        const { error } = await supabase.storage
          .from(BUCKET)
          .upload(objectPath, buffer, {
            contentType: getContentType(filename),
            upsert: false
          });

        if (error) {
          throw error;
        }

        uploadedPaths.push(objectPath);
      }

      const { data: publicData } = supabase.storage
        .from(BUCKET)
        .getPublicUrl(`${gameId}/index.html`);

      const { data, error } = await supabase
        .from("games")
        .insert({
          id: gameId,
          name: name.trim(),
          url: publicData.publicUrl,
          category: typeof category === "string"
            ? category.trim()
            : "その他",
          game_type: "html5",
          storage_path: gameId
        })
        .select()
        .single();

      if (error) {
        throw error;
      }

      res.status(201).json(formatGame(data));

    
    } catch (error) {
      if (uploadedPaths.length > 0) {
        const { error: cleanupError } = await supabase.storage
          .from(BUCKET)
          .remove(uploadedPaths);

        if (cleanupError) {
          console.error("Cleanup error:", cleanupError);
        }
      }

      console.error("ZIP upload error details:", {
        message: error.message,
        statusCode: error.statusCode,
        error: error.error,
        details: error.details,
        hint: error.hint
      });

      res.status(500).json({
        error: "Game upload failed",
        details: error.message || "Unknown error"
      });
    }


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
        : "その他",
      game_type: "url",
      storage_path: null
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
  const { data: game, error: findError } = await supabase
    .from("games")
    .select("*")
    .eq("id", req.params.id)
    .maybeSingle();

  if (findError) {
    return res.status(500).json({ error: findError.message });
  }

  if (!game) {
    return res.status(404).json({ error: "Game not found" });
  }

  if (game.storage_path) {
    const { data: objects, error: listError } = await supabase.storage
      .from(BUCKET)
      .list(game.storage_path, { limit: 1000 });

    if (listError) {
      return res.status(500).json({ error: listError.message });
    }

    const paths = (objects || [])
      .filter(item => item.name)
      .map(item => `${game.storage_path}/${item.name}`);

    if (paths.length) {
      const { error: removeError } = await supabase.storage
        .from(BUCKET)
        .remove(paths);

      if (removeError) {
        return res.status(500).json({ error: removeError.message });
      }
    }
  }

  const { error } = await supabase
    .from("games")
    .delete()
    .eq("id", req.params.id);

  if (error) {
    return res.status(500).json({ error: error.message });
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
