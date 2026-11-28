const express = require("express");
const { pool } = require("../db");
const { requireAuth, requireRole } = require("../middleware/auth");

const router = express.Router();

// GET /api/users/developers
// Only administrators may retrieve active developer accounts for bug assignment.
router.get(
  "/developers",
  requireAuth,
  requireRole("ADMIN"),
  async (req, res) => {
    try {
      const result = await pool.query(
        `SELECT user_id, display_name, email
         FROM users
         WHERE role = 'DEVELOPER'
           AND is_active = TRUE
         ORDER BY display_name ASC`
      );

      return res.status(200).json({
        count: result.rows.length,
        developers: result.rows,
      });
    } catch (error) {
      console.error("Get developers error:", error.message);
      return res.status(500).json({
        error: {
          code: "INTERNAL_ERROR",
          message: "Failed to retrieve developers",
        },
      });
    }
  }
);

module.exports = router;
