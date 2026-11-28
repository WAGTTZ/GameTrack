
const jwt = require("jsonwebtoken");
const { pool } = require("../db");

const COOKIE_NAME = "gametrack_token";

if (
  !process.env.JWT_SECRET ||
  Buffer.byteLength(process.env.JWT_SECRET, "utf8") < 32
) {
  throw new Error("JWT_SECRET must contain at least 32 bytes.");
}

function clearAuthCookie(res) {
  res.clearCookie(COOKIE_NAME, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
  });
}

// 驗證登入狀態
async function requireAuth(req, res, next) {
  const token = req.cookies?.[COOKIE_NAME];

  if (!token) {
    return res.status(401).json({
      error: {
        code: "UNAUTHORIZED",
        message: "請先登入",
      },
    });
  }

  let payload;

  try {
    payload = jwt.verify(token, process.env.JWT_SECRET);
  } catch (error) {
    clearAuthCookie(res);

    return res.status(401).json({
      error: {
        code: "INVALID_TOKEN",
        message: "登入已失效，請重新登入",
      },
    });
  }

  if (!payload.sub) {
    clearAuthCookie(res);

    return res.status(401).json({
      error: {
        code: "INVALID_TOKEN",
        message: "登入已失效，請重新登入",
      },
    });
  }

  try {
    // 每次都向資料庫確認帳號狀態與目前角色
    const result = await pool.query(
      `SELECT user_id, display_name, email, role, is_active
       FROM users
       WHERE user_id = $1`,
      [payload.sub]
    );

    const user = result.rows[0];

    if (!user || !user.is_active) {
      clearAuthCookie(res);

      return res.status(401).json({
        error: {
          code: "ACCOUNT_INACTIVE",
          message: "帳號已停用或不存在",
        },
      });
    }

    req.user = {
      user_id: user.user_id,
      display_name: user.display_name,
      email: user.email,
      role: user.role,
    };

    next();
  } catch (error) {
    console.error("Authentication database error:", error.message);

    return res.status(500).json({
      error: {
        code: "INTERNAL_ERROR",
        message: "驗證登入狀態時發生錯誤",
      },
    });
  }
}

// 角色授權：供後續管理員與開發人員 API 使用
function requireRole(...allowedRoles) {
  return (req, res, next) => {
    if (!req.user || !allowedRoles.includes(req.user.role)) {
      return res.status(403).json({
        error: {
          code: "FORBIDDEN",
          message: "你沒有執行此操作的權限",
        },
      });
    }

    next();
  };
}

module.exports = {
  COOKIE_NAME,
  clearAuthCookie,
  requireAuth,
  requireRole,
};
