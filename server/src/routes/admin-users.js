const express = require("express");
const { pool } = require("../db");
const { requireAuth, requireRole } = require("../middleware/auth");

const router = express.Router();

const ALLOWED_ROLES = new Set(["TESTER", "DEVELOPER", "ADMIN"]);
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

// All role / activation changes through this API share one transaction lock.
// This serializes concurrent admin changes before counting active administrators.
const ADMIN_MUTATION_LOCK = [731245, 1];

function sendError(res, status, code, message) {
  return res.status(status).json({ error: { code, message } });
}

// GET /api/admin/users
// Return the account list to authenticated administrators only.
router.get("/", requireAuth, requireRole("ADMIN"), async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT user_id, display_name, email, role, is_active, created_at, updated_at
       FROM users
       ORDER BY created_at DESC`
    );

    return res.status(200).json({
      count: result.rows.length,
      users: result.rows,
    });
  } catch (error) {
    console.error("Get admin users error:", error.message);
    return sendError(res, 500, "INTERNAL_ERROR", "Failed to retrieve users");
  }
});

// PATCH /api/admin/users/:id
// Body: { "role": "TESTER" | "DEVELOPER" | "ADMIN" }
//       and/or { "is_active": true | false }
router.patch(
  "/:id",
  requireAuth,
  requireRole("ADMIN"),
  async (req, res) => {
    const targetUserId = req.params.id;

    if (!UUID_PATTERN.test(targetUserId)) {
      return sendError(res, 400, "VALIDATION_ERROR", "Invalid user ID");
    }

    const body = req.body && typeof req.body === "object" && !Array.isArray(req.body)
      ? req.body
      : {};
    const keys = Object.keys(body);
    const allowedKeys = new Set(["role", "is_active"]);

    if (keys.length === 0 || keys.some((key) => !allowedKeys.has(key))) {
      return sendError(
        res,
        400,
        "VALIDATION_ERROR",
        "Only role and is_active may be updated"
      );
    }

    if (Object.prototype.hasOwnProperty.call(body, "role") && !ALLOWED_ROLES.has(body.role)) {
      return sendError(res, 400, "VALIDATION_ERROR", "Invalid role");
    }

    if (
      Object.prototype.hasOwnProperty.call(body, "is_active") &&
      typeof body.is_active !== "boolean"
    ) {
      return sendError(res, 400, "VALIDATION_ERROR", "is_active must be a boolean");
    }

    let client;
    let transactionOpen = false;

    try {
      client = await pool.connect();
      await client.query("BEGIN");
      transactionOpen = true;
      await client.query("SET TRANSACTION ISOLATION LEVEL READ COMMITTED");

      // Serialize all changes made through this endpoint.
      await client.query(
        "SELECT pg_advisory_xact_lock($1, $2)",
        ADMIN_MUTATION_LOCK
      );

      // Re-check the acting administrator after waiting for the lock.
      const actorResult = await client.query(
        `SELECT user_id, role, is_active
         FROM users
         WHERE user_id = $1
         FOR UPDATE`,
        [req.user.user_id]
      );
      const actor = actorResult.rows[0];

      if (!actor || actor.role !== "ADMIN" || actor.is_active !== true) {
        await client.query("ROLLBACK");
        transactionOpen = false;
        return sendError(res, 403, "FORBIDDEN", "Administrator access is required");
      }

      const targetResult = await client.query(
        `SELECT user_id, display_name, email, role, is_active
         FROM users
         WHERE user_id = $1
         FOR UPDATE`,
        [targetUserId]
      );
      const target = targetResult.rows[0];

      if (!target) {
        await client.query("ROLLBACK");
        transactionOpen = false;
        return sendError(res, 404, "NOT_FOUND", "User not found");
      }

      const nextRole = Object.prototype.hasOwnProperty.call(body, "role")
        ? body.role
        : target.role;
      const nextIsActive = Object.prototype.hasOwnProperty.call(body, "is_active")
        ? body.is_active
        : target.is_active;

      const targetWillStopBeingActiveAdmin =
        target.role === "ADMIN" &&
        target.is_active === true &&
        (nextRole !== "ADMIN" || nextIsActive !== true);

      if (targetWillStopBeingActiveAdmin) {
        const countResult = await client.query(
          `SELECT COUNT(*)::int AS active_admin_count
           FROM users
           WHERE role = 'ADMIN' AND is_active = TRUE`
        );

        if (countResult.rows[0].active_admin_count <= 1) {
          await client.query("ROLLBACK");
          transactionOpen = false;
          return sendError(
            res,
            409,
            "LAST_ACTIVE_ADMIN",
            "The last active administrator cannot be deactivated or demoted"
          );
        }
      }

      const updateResult = await client.query(
        `UPDATE users
         SET role = $2,
             is_active = $3,
             updated_at = CURRENT_TIMESTAMP
         WHERE user_id = $1
         RETURNING user_id, display_name, email, role, is_active, created_at, updated_at`,
        [targetUserId, nextRole, nextIsActive]
      );

      await client.query("COMMIT");
      transactionOpen = false;

      return res.status(200).json({
        message: "User updated successfully",
        user: updateResult.rows[0],
      });
    } catch (error) {
      if (client && transactionOpen) {
        try {
          await client.query("ROLLBACK");
        } catch (rollbackError) {
          console.error("Admin user rollback error:", rollbackError.message);
        }
      }

      console.error("Update admin user error:", error.message);
      return sendError(res, 500, "INTERNAL_ERROR", "Failed to update user");
    } finally {
      if (client) client.release();
    }
  }
);

module.exports = router;
