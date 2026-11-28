
const express = require("express");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");

const { pool } = require("../db");

const {
  COOKIE_NAME,
  clearAuthCookie,
  requireAuth,
} = require("../middleware/auth");

const router = express.Router();

const TOKEN_DURATION = 2 * 60 * 60 * 1000;

function sendError(res, status, code, message, fieldErrors) {
  const error = { code, message };

  if (fieldErrors) {
    error.fieldErrors = fieldErrors;
  }

  return res.status(status).json({ error });
}

function publicUser(user) {
  return {
    user_id: user.user_id,
    display_name: user.display_name,
    email: user.email,
    role: user.role,
  };
}

function issueTokenCookie(res, userId) {
  const token = jwt.sign(
    { sub: userId },
    process.env.JWT_SECRET,
    { expiresIn: "2h" }
  );

  res.cookie(COOKIE_NAME, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    maxAge: TOKEN_DURATION,
    path: "/",
  });
}

// POST /api/auth/register
router.post("/register", async (req, res) => {
  const body = req.body || {};

  const displayName =
    typeof body.display_name === "string"
      ? body.display_name.trim()
      : "";

  const email =
    typeof body.email === "string"
      ? body.email.trim().toLowerCase()
      : "";

  const password =
    typeof body.password === "string"
      ? body.password
      : "";

  const fieldErrors = {};

  if (displayName.length < 2 || displayName.length > 50) {
    fieldErrors.display_name = "名稱必須為 2–50 個字";
  }

  if (
    email.length > 255 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
  ) {
    fieldErrors.email = "請輸入有效的 Email";
  }

  if (
    password.length < 8 ||
    password.length > 64 ||
    !/[A-Za-z]/.test(password) ||
    !/[0-9]/.test(password)
  ) {
    fieldErrors.password =
      "密碼必須為 8–64 個字，且至少包含一個英文字母及一個數字";
  }

  if (Object.keys(fieldErrors).length > 0) {
    return sendError(
      res,
      400,
      "VALIDATION_ERROR",
      "請檢查輸入欄位",
      fieldErrors
    );
  }

  try {
    const passwordHash = await bcrypt.hash(password, 10);

    const result = await pool.query(
      `INSERT INTO users
        (display_name, email, password_hash, role, is_active)
       VALUES ($1, $2, $3, 'TESTER', TRUE)
       RETURNING user_id, display_name, email, role`,
      [displayName, email, passwordHash]
    );

    const user = result.rows[0];

    // 註冊成功後自動建立登入工作階段
    issueTokenCookie(res, user.user_id);

    return res.status(201).json({
      message: "註冊成功",
      user: publicUser(user),
    });
  } catch (error) {
    if (error.code === "23505") {
      return sendError(
        res,
        409,
        "EMAIL_ALREADY_EXISTS",
        "此 Email 已被使用"
      );
    }

    console.error("Registration error:", error.message);

    return sendError(
      res,
      500,
      "INTERNAL_ERROR",
      "註冊時發生伺服器錯誤"
    );
  }
});

// POST /api/auth/login
router.post("/login", async (req, res) => {
  const body = req.body || {};

  const email =
    typeof body.email === "string"
      ? body.email.trim().toLowerCase()
      : "";

  const password =
    typeof body.password === "string"
      ? body.password
      : "";

  if (!email || !password) {
    return sendError(
      res,
      400,
      "VALIDATION_ERROR",
      "請輸入 Email 和密碼"
    );
  }

  try {
    const result = await pool.query(
      `SELECT user_id, display_name, email,
              password_hash, role, is_active
       FROM users
       WHERE email = $1`,
      [email]
    );

    const user = result.rows[0];

    const passwordValid = user
      ? await bcrypt.compare(password, user.password_hash)
      : false;

    // 不透露帳號是否存在或是否停用
    if (!user || !passwordValid || !user.is_active) {
      return sendError(
        res,
        401,
        "LOGIN_FAILED",
        "Email 或密碼錯誤，或帳號目前無法使用"
      );
    }

    issueTokenCookie(res, user.user_id);

    return res.status(200).json({
      message: "登入成功",
      user: publicUser(user),
    });
  } catch (error) {
    console.error("Login error:", error.message);

    return sendError(
      res,
      500,
      "INTERNAL_ERROR",
      "登入時發生伺服器錯誤"
    );
  }
});

// POST /api/auth/logout
router.post("/logout", requireAuth, (req, res) => {
  clearAuthCookie(res);

  return res.status(200).json({
    message: "登出成功",
  });
});

// GET /api/auth/me
router.get("/me", requireAuth, (req, res) => {
  return res.status(200).json({
    user: req.user,
  });
});

module.exports = router;
