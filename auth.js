const crypto = require("crypto");
const express = require("express");
const { promisify } = require("util");
const { pool } = require("./db");

const scrypt = promisify(crypto.scrypt);
const COOKIE = "fr_sid";
const SESSION_DAYS = 30;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const sha = (value) => crypto.createHash("sha256").update(value).digest("hex");

async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = await scrypt(password, salt, 64);
  return `scrypt$${salt.toString("hex")}$${hash.toString("hex")}`;
}

async function verifyPassword(password, stored) {
  const [, salt, hash] = stored.split("$");
  const expected = Buffer.from(hash, "hex");
  const actual = await scrypt(password, Buffer.from(salt, "hex"), 64);
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

// Для несуществующего email тратим столько же времени, чтобы нельзя было угадать, есть ли он в базе
let dummyHash;
async function dummyVerify(password) {
  dummyHash ||= hashPassword("not-a-real-password");
  await verifyPassword(password, await dummyHash);
}

// Ограничение частоты запросов (в памяти процесса)
const hits = new Map();
function limit(max, windowMs) {
  return (req, res, next) => {
    const key = `${req.ip}|${req.path}`, now = Date.now(), entry = hits.get(key);
    if (!entry || entry.reset < now) {
      hits.set(key, { count: 1, reset: now + windowMs });
      return next();
    }
    if (++entry.count > max) {
      res.set("Retry-After", Math.ceil((entry.reset - now) / 1000));
      return res.status(429).json({ error: "Слишком много попыток, попробуйте позже" });
    }
    next();
  };
}
setInterval(() => {
  const now = Date.now();
  for (const [key, entry] of hits) if (entry.reset < now) hits.delete(key);
}, 10 * 60 * 1000).unref();

function readToken(req) {
  const part = (req.headers.cookie || "").split(/;\s*/).find((c) => c.startsWith(`${COOKIE}=`));
  return part ? part.slice(COOKIE.length + 1) : "";
}

async function startSession(req, res, userId) {
  const token = crypto.randomBytes(32).toString("hex");
  await pool.query("DELETE FROM sessions WHERE expires_at < now()");
  await pool.query(
    "INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1, $2, now() + interval '30 days')",
    [sha(token), userId]
  );
  res.cookie(COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: req.secure,
    maxAge: SESSION_DAYS * 24 * 3600 * 1000,
    path: "/"
  });
}

async function requireAuth(req, res, next) {
  const token = readToken(req);
  if (token) {
    const { rows } = await pool.query(
      `SELECT u.id, u.email, u.name FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = $1 AND s.expires_at > now()`,
      [sha(token)]
    );
    if (rows[0]) {
      req.user = rows[0];
      req.tokenHash = sha(token);
      return next();
    }
  }
  res.status(401).json({ error: "Требуется вход" });
}

function readRegistration(body) {
  const email = String(body?.email ?? "").trim().toLowerCase();
  const name = String(body?.name ?? "").trim();
  const password = String(body?.password ?? "");
  if (!EMAIL_RE.test(email) || email.length > 254) return { error: "Введите корректный email" };
  if (name.length < 2 || name.length > 60) return { error: "Имя: от 2 до 60 символов" };
  if (password.length < 8 || password.length > 128) return { error: "Пароль: от 8 до 128 символов" };
  return { email, name, password };
}

const router = express.Router();

router.post("/register", limit(20, 15 * 60 * 1000), async (req, res) => {
  const c = readRegistration(req.body);
  if (c.error) return res.status(400).json({ error: c.error });

  let user;
  try {
    const result = await pool.query(
      "INSERT INTO users (email, name, password_hash) VALUES ($1, $2, $3) RETURNING id, email, name",
      [c.email, c.name, await hashPassword(c.password)]
    );
    user = result.rows[0];
  } catch (err) {
    if (err.code === "23505") return res.status(409).json({ error: "Этот email уже зарегистрирован" });
    throw err;
  }

  // Первый пользователь забирает задачи, созданные до появления входа
  await pool.query(
    "UPDATE tasks SET user_id = $1 WHERE user_id IS NULL AND (SELECT count(*) FROM users) = 1",
    [user.id]
  );
  await startSession(req, res, user.id);
  res.status(201).json(user);
});

router.post("/login", limit(10, 15 * 60 * 1000), async (req, res) => {
  const email = String(req.body?.email ?? "").trim().toLowerCase();
  const password = String(req.body?.password ?? "");
  const reject = () => res.status(401).json({ error: "Неверный email или пароль" });
  if (!email || !password || password.length > 128) return reject();

  const { rows } = await pool.query(
    "SELECT id, email, name, password_hash FROM users WHERE lower(email) = $1",
    [email]
  );
  const user = rows[0];
  if (!user) {
    await dummyVerify(password);
    return reject();
  }
  if (!(await verifyPassword(password, user.password_hash))) return reject();

  await startSession(req, res, user.id);
  res.json({ id: user.id, email: user.email, name: user.name });
});

router.post("/logout", requireAuth, async (req, res) => {
  await pool.query("DELETE FROM sessions WHERE token_hash = $1", [req.tokenHash]);
  res.clearCookie(COOKIE, { path: "/" });
  res.status(204).end();
});

router.get("/me", requireAuth, (req, res) => res.json(req.user));

// Удаление аккаунта со всеми задачами; нужен пароль
router.delete("/me", requireAuth, limit(10, 15 * 60 * 1000), async (req, res) => {
  const { rows } = await pool.query("SELECT password_hash FROM users WHERE id = $1", [req.user.id]);
  const password = String(req.body?.password ?? "");
  if (!rows[0] || !password || !(await verifyPassword(password, rows[0].password_hash))) {
    return res.status(403).json({ error: "Неверный пароль" });
  }
  await pool.query("DELETE FROM users WHERE id = $1", [req.user.id]);
  res.clearCookie(COOKIE, { path: "/" });
  res.status(204).end();
});

module.exports = { router, requireAuth };
