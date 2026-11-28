
const express = require("express");
const { pool } = require("../db");

const {
  requireAuth,
  requireRole,
} = require("../middleware/auth");

const router = express.Router();

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const PROJECT_KEY_PATTERN = /^[A-Z0-9_-]{2,12}$/;

function sendError(res, status, code, message, fieldErrors) {
  const error = { code, message };

  if (fieldErrors) {
    error.fieldErrors = fieldErrors;
  }

  return res.status(status).json({ error });
}

function validateProjectId(id) {
  return UUID_PATTERN.test(id);
}

function validateProjectFields(body, isUpdate = false) {
  const fieldErrors = {};
  const data = {};

  if (
    !body ||
    typeof body !== "object" ||
    Array.isArray(body)
  ) {
    return {
      data,
      fieldErrors: { body: "請提供有效的 JSON 物件" },
    };
  }

  const allowedFields = [
    "project_key",
    "name",
    "description",
    ...(isUpdate ? ["is_active"] : []),
  ];

  const unexpectedFields = Object.keys(body).filter(
    (key) => !allowedFields.includes(key)
  );

  if (unexpectedFields.length > 0) {
    return {
      data,
      fieldErrors: {
        body: `不允許的欄位：${unexpectedFields.join(", ")}`,
      },
    };
  }

  if (
    !isUpdate ||
    Object.prototype.hasOwnProperty.call(body, "project_key")
  ) {
    if (typeof body.project_key !== "string") {
      fieldErrors.project_key = "專案代號必須是文字";
    } else {
      data.project_key = body.project_key.trim().toUpperCase();

      if (!PROJECT_KEY_PATTERN.test(data.project_key)) {
        fieldErrors.project_key =
          "專案代號必須為 2–12 個字元，只能使用大寫英文、數字、底線及連字號";
      }
    }
  }

  if (
    !isUpdate ||
    Object.prototype.hasOwnProperty.call(body, "name")
  ) {
    if (typeof body.name !== "string") {
      fieldErrors.name = "專案名稱必須是文字";
    } else {
      data.name = body.name.trim();

      if (data.name.length < 2 || data.name.length > 100) {
        fieldErrors.name = "專案名稱必須為 2–100 個字元";
      }
    }
  }

  if (
    Object.prototype.hasOwnProperty.call(body, "description")
  ) {
    if (
      body.description !== null &&
      typeof body.description !== "string"
    ) {
      fieldErrors.description = "專案描述必須是文字或 null";
    } else {
      data.description =
        typeof body.description === "string"
          ? body.description.trim() || null
          : null;

      if (
        typeof data.description === "string" &&
        data.description.length > 2000
      ) {
        fieldErrors.description = "專案描述不得超過 2000 個字元";
      }
    }
  } else if (!isUpdate) {
    data.description = null;
  }

  if (
    Object.prototype.hasOwnProperty.call(body, "is_active")
  ) {
    if (typeof body.is_active !== "boolean") {
      fieldErrors.is_active = "is_active 必須是 true 或 false";
    } else {
      data.is_active = body.is_active;
    }
  }

  return { data, fieldErrors };
}

// GET /api/projects
// 所有登入者可以查看啟用中的專案
// ADMIN 可透過 include_inactive=true 查看全部專案
router.get("/", requireAuth, async (req, res) => {
  const includeInactive =
    req.user.role === "ADMIN" &&
    req.query.include_inactive === "true";

  try {
    const result = await pool.query(
      `SELECT
         project_id,
         project_key,
         name,
         description,
         created_by,
         is_active,
         created_at
       FROM game_projects
       WHERE is_active = TRUE OR $1::boolean = TRUE
       ORDER BY created_at DESC`,
      [includeInactive]
    );

    return res.status(200).json({
      count: result.rows.length,
      projects: result.rows,
    });
  } catch (error) {
    console.error("Get projects error:", error.message);

    return sendError(
      res,
      500,
      "INTERNAL_ERROR",
      "取得專案列表時發生錯誤"
    );
  }
});

// GET /api/projects/:id
router.get("/:id", requireAuth, async (req, res) => {
  const { id } = req.params;

  if (!validateProjectId(id)) {
    return sendError(
      res,
      400,
      "INVALID_PROJECT_ID",
      "專案 ID 格式不正確"
    );
  }

  const isAdmin = req.user.role === "ADMIN";

  try {
    const result = await pool.query(
      `SELECT
         project_id,
         project_key,
         name,
         description,
         created_by,
         is_active,
         created_at
       FROM game_projects
       WHERE project_id = $1
         AND (is_active = TRUE OR $2::boolean = TRUE)`,
      [id, isAdmin]
    );

    if (result.rows.length === 0) {
      return sendError(
        res,
        404,
        "PROJECT_NOT_FOUND",
        "找不到此專案"
      );
    }

    return res.status(200).json({
      project: result.rows[0],
    });
  } catch (error) {
    console.error("Get project error:", error.message);

    return sendError(
      res,
      500,
      "INTERNAL_ERROR",
      "取得專案資料時發生錯誤"
    );
  }
});

// POST /api/projects
// 僅 ADMIN 可以建立專案
router.post(
  "/",
  requireAuth,
  requireRole("ADMIN"),
  async (req, res) => {
    const { data, fieldErrors } = validateProjectFields(
      req.body,
      false
    );

    if (Object.keys(fieldErrors).length > 0) {
      return sendError(
        res,
        400,
        "VALIDATION_ERROR",
        "請檢查專案資料",
        fieldErrors
      );
    }

    try {
      const result = await pool.query(
        `INSERT INTO game_projects
          (project_key, name, description, created_by)
         VALUES ($1, $2, $3, $4)
         RETURNING
           project_id,
           project_key,
           name,
           description,
           created_by,
           is_active,
           created_at`,
        [
          data.project_key,
          data.name,
          data.description,
          req.user.user_id,
        ]
      );

      return res.status(201).json({
        message: "專案建立成功",
        project: result.rows[0],
      });
    } catch (error) {
      if (error.code === "23505") {
        return sendError(
          res,
          409,
          "PROJECT_KEY_ALREADY_EXISTS",
          "此專案代號已經存在"
        );
      }

      if (error.code === "23514") {
        return sendError(
          res,
          400,
          "CONSTRAINT_VIOLATION",
          "專案資料不符合資料庫限制"
        );
      }

      console.error("Create project error:", error.message);

      return sendError(
        res,
        500,
        "INTERNAL_ERROR",
        "建立專案時發生錯誤"
      );
    }
  }
);

// PATCH /api/projects/:id
// 僅 ADMIN 可以修改或停用專案
router.patch(
  "/:id",
  requireAuth,
  requireRole("ADMIN"),
  async (req, res) => {
    const { id } = req.params;

    if (!validateProjectId(id)) {
      return sendError(
        res,
        400,
        "INVALID_PROJECT_ID",
        "專案 ID 格式不正確"
      );
    }

    const { data, fieldErrors } = validateProjectFields(
      req.body,
      true
    );

    if (Object.keys(fieldErrors).length > 0) {
      return sendError(
        res,
        400,
        "VALIDATION_ERROR",
        "請檢查專案資料",
        fieldErrors
      );
    }

    const fields = {
      project_key: "project_key",
      name: "name",
      description: "description",
      is_active: "is_active",
    };

    const updates = [];
    const values = [];

    for (const [key, column] of Object.entries(fields)) {
      if (Object.prototype.hasOwnProperty.call(data, key)) {
        values.push(data[key]);
        updates.push(`${column} = $${values.length}`);
      }
    }

    if (updates.length === 0) {
      return sendError(
        res,
        400,
        "EMPTY_UPDATE",
        "至少需要提供一個要修改的欄位"
      );
    }

    values.push(id);

    try {
      const result = await pool.query(
        `UPDATE game_projects
         SET ${updates.join(", ")}
         WHERE project_id = $${values.length}
         RETURNING
           project_id,
           project_key,
           name,
           description,
           created_by,
           is_active,
           created_at`,
        values
      );

      if (result.rows.length === 0) {
        return sendError(
          res,
          404,
          "PROJECT_NOT_FOUND",
          "找不到此專案"
        );
      }

      return res.status(200).json({
        message: "專案更新成功",
        project: result.rows[0],
      });
    } catch (error) {
      if (error.code === "23505") {
        return sendError(
          res,
          409,
          "PROJECT_KEY_ALREADY_EXISTS",
          "此專案代號已經存在"
        );
      }

      if (error.code === "23514") {
        return sendError(
          res,
          400,
          "CONSTRAINT_VIOLATION",
          "專案資料不符合資料庫限制"
        );
      }

      console.error("Update project error:", error.message);

      return sendError(
        res,
        500,
        "INTERNAL_ERROR",
        "更新專案時發生錯誤"
      );
    }
  }
);

module.exports = router;
