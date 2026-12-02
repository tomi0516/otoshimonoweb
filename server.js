require("dotenv").config();

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const https = require("node:https");
const express = require("express");
const helmet = require("helmet");
const session = require("express-session");
const Database = require("better-sqlite3");
const bcrypt = require("bcryptjs");
const multer = require("multer");
const rateLimit = require("express-rate-limit");

const ROOT = __dirname;
const DATA_DIR = path.join(ROOT, "data");
const IMAGE_DIR = path.join(DATA_DIR, "images");
fs.mkdirSync(IMAGE_DIR, { recursive: true });

const host = process.env.HOST || "127.0.0.1";
const port = Number(process.env.PORT || 3000);
const keyPath = process.env.HTTPS_KEY_PATH;
const certPath = process.env.HTTPS_CERT_PATH;
const tlsEnabled = Boolean(keyPath && certPath);
if ((keyPath && !certPath) || (!keyPath && certPath)) {
  throw new Error("HTTPS_KEY_PATH と HTTPS_CERT_PATH は両方設定してください。");
}
if (host !== "127.0.0.1" && host !== "localhost" && !tlsEnabled) {
  throw new Error("校内LANへ公開する場合はHTTPS証明書が必要です。HTTPS設定をしてからHOSTにサーバーPCの校内IPを指定してください。");
}

let settingsPath = path.join(DATA_DIR, "server-settings.json");
let settings;
if (fs.existsSync(settingsPath)) {
  settings = JSON.parse(fs.readFileSync(settingsPath, "utf8"));
} else {
  settings = { sessionSecret: crypto.randomBytes(48).toString("hex") };
  fs.writeFileSync(settingsPath, JSON.stringify(settings, null, 2), { mode: 0o600 });
}

const db = new Database(path.join(DATA_DIR, "otoshimono.sqlite"));
db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");
db.exec(`
  CREATE TABLE IF NOT EXISTS lost_items (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    category TEXT NOT NULL,
    image TEXT NOT NULL DEFAULT '',
    foundPlace TEXT NOT NULL DEFAULT '',
    storagePlace TEXT NOT NULL DEFAULT '',
    foundDate TEXT NOT NULL DEFAULT '',
    description TEXT NOT NULL DEFAULT '',
    isNew INTEGER NOT NULL DEFAULT 1,
    status TEXT NOT NULL,
    createdAt TEXT NOT NULL,
    updatedAt TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS student_reports (
    itemId TEXT PRIMARY KEY REFERENCES lost_items(id) ON DELETE CASCADE,
    studentId TEXT NOT NULL,
    studentName TEXT NOT NULL,
    createdAt TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS return_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    itemId TEXT NOT NULL,
    itemName TEXT NOT NULL,
    returnedAt TEXT NOT NULL
  );
`);

class SQLiteSessionStore extends session.Store {
  constructor(database) {
    super();
    this.database = database;
    database.exec("CREATE TABLE IF NOT EXISTS web_sessions (sid TEXT PRIMARY KEY, sess TEXT NOT NULL, expires INTEGER NOT NULL)");
    this.read = database.prepare("SELECT sess,expires FROM web_sessions WHERE sid=?");
    this.write = database.prepare("INSERT INTO web_sessions (sid,sess,expires) VALUES (?,?,?) ON CONFLICT(sid) DO UPDATE SET sess=excluded.sess,expires=excluded.expires");
    this.remove = database.prepare("DELETE FROM web_sessions WHERE sid=?");
    this.expire = database.prepare("DELETE FROM web_sessions WHERE expires<=?");
    this.cleanupTimer = setInterval(() => this.expire.run(Date.now()), 60 * 60 * 1000);
    this.cleanupTimer.unref();
  }
  get(sid, callback) {
    try {
      const row = this.read.get(sid);
      if (!row || row.expires <= Date.now()) {
        if (row) this.remove.run(sid);
        return callback(null, null);
      }
      callback(null, JSON.parse(row.sess));
    } catch (error) { callback(error); }
  }
  set(sid, sess, callback) {
    try {
      const expires = sess.cookie?.expires
        ? new Date(sess.cookie.expires).getTime()
        : Date.now() + (sess.cookie?.maxAge || 8 * 60 * 60 * 1000);
      this.write.run(sid, JSON.stringify(sess), expires);
      if (callback) callback(null);
    } catch (error) { if (callback) callback(error); }
  }
  touch(sid, sess, callback) {
    this.set(sid, sess, callback);
  }
  destroy(sid, callback) {
    try {
      this.remove.run(sid);
      if (callback) callback(null);
    } catch (error) { if (callback) callback(error); }
  }
}

const app = express();
app.disable("x-powered-by");
app.use(helmet({
  contentSecurityPolicy: { directives: {
    defaultSrc: ["'self'"], baseUri: ["'self'"], formAction: ["'self'"],
    frameAncestors: ["'none'"], objectSrc: ["'none'"], imgSrc: ["'self'", "data:"],
    scriptSrc: ["'self'"], styleSrc: ["'self'", "'unsafe-inline'"],
    connectSrc: ["'self'"], mediaSrc: ["'self'"]
  } },
  crossOriginResourcePolicy: { policy: "same-origin" }
}));
app.use(express.json({ limit: "100kb" }));
app.use(express.urlencoded({ extended: false, limit: "20kb" }));
app.use(session({
  store: new SQLiteSessionStore(db),
  name: "otoshimono.sid",
  secret: settings.sessionSecret,
  resave: false,
  saveUninitialized: false,
  cookie: { httpOnly: true, sameSite: "strict", secure: tlsEnabled, maxAge: 8 * 60 * 60 * 1000 }
}));

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 8 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => {
    const allowed = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"]);
    cb(allowed.has(file.mimetype) ? null : new Error("JPEG、PNG、WebP、GIF画像を選んでください。"), allowed.has(file.mimetype));
  }
});

const loginLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 8, standardHeaders: "draft-8", legacyHeaders: false });
const submissionLimiter = rateLimit({ windowMs: 10 * 60 * 1000, limit: 20, standardHeaders: "draft-8", legacyHeaders: false });

function requireTeacher(req, res, next) {
  if (req.session?.teacher === true) return next();
  return res.status(401).json({ error: "先生ログインが必要です。" });
}

function clean(value, max = 300) {
  return String(value ?? "").trim().slice(0, max);
}

function publicItem(row) {
  return {
    id: row.id,
    name: row.name,
    category: row.category,
    image: row.image,
    foundPlace: row.foundPlace,
    storagePlace: row.storagePlace,
    foundDate: row.foundDate,
    description: row.description,
    isNew: Boolean(row.isNew),
    status: row.status,
    createdAt: row.createdAt
  };
}

function saveImage(file) {
  if (!file) return "";
  const extension = ({ "image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp", "image/gif": ".gif" })[file.mimetype];
  const fileName = crypto.randomUUID() + extension;
  fs.writeFileSync(path.join(IMAGE_DIR, fileName), file.buffer, { flag: "wx" });
  return "/local-images/" + fileName;
}

function deleteImageIfLocal(url) {
  if (!url || !url.startsWith("/local-images/")) return;
  const fileName = path.basename(url);
  const target = path.join(IMAGE_DIR, fileName);
  if (path.dirname(target) === IMAGE_DIR && fs.existsSync(target)) fs.unlinkSync(target);
}

const statements = {
  publicItems: db.prepare("SELECT * FROM lost_items WHERE status = '保管中' ORDER BY createdAt DESC"),
  adminItems: db.prepare(`SELECT i.*, r.studentId, r.studentName
    FROM lost_items i LEFT JOIN student_reports r ON r.itemId = i.id
    ORDER BY CASE i.status WHEN '確認中' THEN 0 WHEN '保管中' THEN 1 ELSE 2 END, i.createdAt DESC`),
  insertItem: db.prepare(`INSERT INTO lost_items
    (id,name,category,image,foundPlace,storagePlace,foundDate,description,isNew,status,createdAt,updatedAt)
    VALUES (@id,@name,@category,@image,@foundPlace,@storagePlace,@foundDate,@description,@isNew,@status,@createdAt,@updatedAt)`),
  insertReport: db.prepare("INSERT INTO student_reports (itemId,studentId,studentName,createdAt) VALUES (?,?,?,?)"),
  updateItem: db.prepare(`UPDATE lost_items SET name=@name,category=@category,image=@image,foundPlace=@foundPlace,
    storagePlace=@storagePlace,foundDate=@foundDate,description=@description,status=@status,updatedAt=@updatedAt
    WHERE id=@id`)
};

const itemUpdateClients = new Set();
function broadcastPublicItems() {
  const message = "event: items-updated\ndata: " + JSON.stringify(statements.publicItems.all().map(publicItem)) + "\n\n";
  for (const client of itemUpdateClients) {
    try {
      if (client.writableEnded || client.destroyed) itemUpdateClients.delete(client);
      else client.write(message);
    } catch {
      itemUpdateClients.delete(client);
    }
  }
}
app.get("/api/session", (req, res) => res.json({ loggedIn: req.session?.teacher === true }));

app.post("/api/login", loginLimiter, async (req, res, next) => {
  try {
    const teacherPath = path.join(DATA_DIR, "teacher.json");
    if (!fs.existsSync(teacherPath)) return res.status(503).json({ error: "先生アカウントが未設定です。サーバーPCで npm run create-teacher を実行してください。" });
    const teacher = JSON.parse(fs.readFileSync(teacherPath, "utf8"));
    const email = clean(req.body.email, 200).toLowerCase();
    const password = String(req.body.password || "");
    const ok = email === teacher.email && await bcrypt.compare(password, teacher.passwordHash);
    if (!ok) return res.status(401).json({ error: "メールアドレスまたはパスワードが違います。" });
    req.session.regenerate(error => {
      if (error) return next(error);
      req.session.teacher = true;
      req.session.save(error2 => error2 ? next(error2) : res.json({ ok: true }));
    });
  } catch (error) { next(error); }
});

app.post("/api/logout", requireTeacher, (req, res, next) => {
  req.session.destroy(error => {
    if (error) return next(error);
    res.clearCookie("otoshimono.sid", { httpOnly: true, sameSite: "strict", secure: tlsEnabled });
    res.json({ ok: true });
  });
});

app.get("/api/items", (_req, res) => {
  res.json(statements.publicItems.all().map(publicItem));
});

app.get("/api/items/stream", (req, res) => {
  res.status(200);
  res.set({
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache, no-transform",
    "Connection": "keep-alive",
    "X-Accel-Buffering": "no"
  });
  res.flushHeaders();
  itemUpdateClients.add(res);
  res.write("event: items-updated\ndata: " + JSON.stringify(statements.publicItems.all().map(publicItem)) + "\n\n");
  const heartbeat = setInterval(() => {
    if (!res.writableEnded) res.write(": keep-alive\n\n");
  }, 25000);
  res.on("close", () => {
    clearInterval(heartbeat);
    itemUpdateClients.delete(res);
  });
});
app.post("/api/reports", submissionLimiter, upload.single("image"), (req, res, next) => {
  try {
    const studentId = clean(req.body.studentId, 4);
    const studentName = clean(req.body.studentName, 50);
    const name = clean(req.body.name, 100);
    if (!/^\d{4}$/.test(studentId)) return res.status(400).json({ error: "学籍番号は4桁の数字で入力してください。" });
    if (!studentName) return res.status(400).json({ error: "氏名を入力してください。" });
    if (!name) return res.status(400).json({ error: "落とし物名を入力してください。" });
    const now = new Date().toISOString();
    const id = crypto.randomUUID();
    const image = saveImage(req.file);
    const create = db.transaction(() => {
      statements.insertItem.run({
        id, name, category: clean(req.body.category, 40), image,
        foundPlace: clean(req.body.foundPlace, 150), storagePlace: clean(req.body.storagePlace, 150),
        foundDate: clean(req.body.foundDate, 10), description: clean(req.body.description, 1000),
        isNew: 1, status: "確認中", createdAt: now, updatedAt: now
      });
      statements.insertReport.run(id, studentId, studentName, now);
    });
    create();
    res.status(201).json({ ok: true });
  } catch (error) { next(error); }
});

app.get("/api/admin/items", requireTeacher, (req, res) => {
  const rows = statements.adminItems.all().map(row => ({ ...publicItem(row), studentId: row.studentId || "", studentName: row.studentName || (!row.studentId ? "教員" : "") }));
  res.json(rows);
});

app.get("/api/admin/history", requireTeacher, (_req, res) => {
  res.json(db.prepare("SELECT * FROM return_history ORDER BY returnedAt DESC").all());
});

app.post("/api/admin/items", requireTeacher, upload.single("image"), (req, res, next) => {
  try {
    const name = clean(req.body.name, 100);
    if (!name) return res.status(400).json({ error: "落とし物名を入力してください。" });
    const now = new Date().toISOString();
    const id = crypto.randomUUID();
    statements.insertItem.run({
      id, name, category: clean(req.body.category, 40), image: saveImage(req.file),
      foundPlace: clean(req.body.foundPlace, 150), storagePlace: clean(req.body.storagePlace, 150),
      foundDate: clean(req.body.foundDate, 10), description: clean(req.body.description, 1000),
      isNew: 1, status: "保管中", createdAt: now, updatedAt: now
    });
    broadcastPublicItems();
    res.status(201).json({ ok: true, id });
  } catch (error) { next(error); }
});

app.patch("/api/admin/items/:id", requireTeacher, upload.single("image"), (req, res, next) => {
  try {
    const old = db.prepare("SELECT * FROM lost_items WHERE id=?").get(req.params.id);
    if (!old) return res.status(404).json({ error: "落とし物が見つかりません。" });
    const nextImage = req.file ? saveImage(req.file) : old.image;
    statements.updateItem.run({
      id: old.id, name: clean(req.body.name, 100) || old.name,
      category: clean(req.body.category, 40) || old.category, image: nextImage,
      foundPlace: clean(req.body.foundPlace, 150), storagePlace: clean(req.body.storagePlace, 150),
      foundDate: clean(req.body.foundDate, 10), description: clean(req.body.description, 1000),
      status: old.status, updatedAt: new Date().toISOString()
    });
    if (req.file) deleteImageIfLocal(old.image);
    broadcastPublicItems();
    res.json({ ok: true });
  } catch (error) { next(error); }
});

app.post("/api/admin/items/:id/status", requireTeacher, (req, res, next) => {
  try {
    const status = clean(req.body.status, 20);
    if (!["確認中", "保管中", "返却済み"].includes(status)) return res.status(400).json({ error: "状態が正しくありません。" });
    const row = db.prepare("SELECT id,name,status FROM lost_items WHERE id=?").get(req.params.id);
    if (!row) return res.status(404).json({ error: "落とし物が見つかりません。" });
    const update = db.transaction(() => {
      db.prepare("UPDATE lost_items SET status=?,updatedAt=? WHERE id=?").run(status, new Date().toISOString(), row.id);
      if (status === "返却済み" && row.status !== "返却済み") {
        db.prepare("INSERT INTO return_history (itemId,itemName,returnedAt) VALUES (?,?,?)").run(row.id, row.name, new Date().toISOString());
      }
    });
    update();
    broadcastPublicItems();
    res.json({ ok: true });
  } catch (error) { next(error); }
});

app.delete("/api/admin/returned-items/older-than-seven-days", requireTeacher, (req, res, next) => {
  try {
    const cutoff = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
    const eligible = db.prepare("SELECT i.id, i.image FROM lost_items i WHERE i.status = '返却済み' AND EXISTS (SELECT 1 FROM return_history h WHERE h.itemId = i.id) AND (SELECT MAX(h.returnedAt) FROM return_history h WHERE h.itemId = i.id) < ?").all(cutoff);
    const removeItems = db.transaction(rows => {
      const remove = db.prepare("DELETE FROM lost_items WHERE id = ? AND status = '返却済み'");
      for (const row of rows) remove.run(row.id);
    });
    removeItems(eligible);
    broadcastPublicItems();
    for (const row of eligible) deleteImageIfLocal(row.image);
    res.json({ ok: true, deletedCount: eligible.length });
  } catch (error) { next(error); }
});
app.delete("/api/admin/items/:id", requireTeacher, (req, res, next) => {
  try {
    const row = db.prepare("SELECT image FROM lost_items WHERE id=?").get(req.params.id);
    if (!row) return res.status(404).json({ error: "落とし物が見つかりません。" });
    db.prepare("DELETE FROM lost_items WHERE id=?").run(req.params.id);
    broadcastPublicItems();
    deleteImageIfLocal(row.image);
    res.json({ ok: true });
  } catch (error) { next(error); }
});

app.get("/local-images/:file", (req, res) => {
  const file = path.basename(req.params.file);
  if (file !== req.params.file) return res.sendStatus(404);
  res.sendFile(path.join(IMAGE_DIR, file), { dotfiles: "deny" }, error => {
    if (error && !res.headersSent) res.sendStatus(404);
  });
});

app.use("/api", (error, _req, res, _next) => {
  if (error instanceof multer.MulterError) return res.status(400).json({ error: error.code === "LIMIT_FILE_SIZE" ? "画像は8MB以下にしてください。" : "画像を受け取れませんでした。" });
  console.error(error);
  res.status(500).json({ error: "サーバーで処理できませんでした。" });
});

app.use((req, res, next) => {
  const blocked = /^\/(?:server\.js|package(?:-lock)?\.json|\.env|\.git|data|scripts|node_modules|js\/firebase\.js|firebase\.json|firestore\.rules)(?:\/|$)/i;
  if (blocked.test(req.path)) return res.sendStatus(404);
  next();
});
app.use(express.static(ROOT, { dotfiles: "deny", index: "index.html", extensions: ["html"] }));

app.use((error, _req, res, _next) => {
  console.error(error);
  res.status(400).send("リクエストを処理できませんでした。");
});

const server = tlsEnabled
  ? https.createServer({ key: fs.readFileSync(keyPath), cert: fs.readFileSync(certPath) }, app)
  : app;
server.listen(port, host, () => {
  console.log(`お帰りママ LAN サーバー: ${tlsEnabled ? "https" : "http"}://${host}:${port}`);
});
