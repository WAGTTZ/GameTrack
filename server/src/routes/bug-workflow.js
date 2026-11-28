
const express = require("express");
const { pool } = require("../db");

const {
  requireAuth,
  requireRole,
} = require("../middleware/auth");

const router = express.Router();

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const ALLOWED_TRANSITIONS = {
  NEW: ["IN_PROGRESS"],
  IN_PROGRESS: ["RETESTING"],
  RETESTING: ["CLOSED", "REOPENED"],
  REOPENED: ["IN_PROGRESS"],
  CLOSED: [],
};

function sendError(res, status, code, message) {
  return res.status(status).json({
    error: { code, message },
  });
}

function rollback(client) {
  return client.query("ROLLBACK");
}

// --------------------------------------------------
// PATCH /api/bugs/:id/assignee
// ADMIN assigns or removes a developer.
// --------------------------------------------------

router.patch(
  "/:id/assignee",
  requireAuth,
  requireRole("ADMIN"),
  async (req, res) => {
    const { id } = req.params;
    const assigneeId = req.body?.assignee_id;

    if (!UUID_PATTERN.test(id)) {
      return sendError(
        res, 400, "INVALID_BUG_ID", "Invalid bug ID"
      );
    }

    if (
      assigneeId !== null &&
      (
        typeof assigneeId !== "string" ||
        !UUID_PATTERN.test(assigneeId)
      )
    ) {
      return sendError(
        res, 400, "INVALID_ASSIGNEE", "Invalid assignee ID"
      );
    }

    const client = await pool.connect();
    let inTransaction = false;

    try {
      await client.query("BEGIN");
      inTransaction = true;

      const bugResult = await client.query(
        `SELECT bug_id, status
         FROM bug_reports
         WHERE bug_id = $1
         FOR UPDATE`,
        [id]
      );

      if (bugResult.rows.length === 0) {
        await rollback(client);
        inTransaction = false;

        return sendError(
          res, 404, "BUG_NOT_FOUND", "Bug report not found"
        );
      }

      if (bugResult.rows[0].status === "CLOSED") {
        await rollback(client);
        inTransaction = false;

        return sendError(
          res, 409, "BUG_ALREADY_CLOSED",
          "Cannot assign a closed bug"
        );
      }

      if (assigneeId !== null) {
        const developerResult = await client.query(
          `SELECT user_id
           FROM users
           WHERE user_id = $1
             AND role = 'DEVELOPER'
             AND is_active = TRUE`,
          [assigneeId]
        );

        if (developerResult.rows.length === 0) {
          await rollback(client);
          inTransaction = false;

          return sendError(
            res, 400, "INVALID_DEVELOPER",
            "The selected user is not an active developer"
          );
        }
      }

      const result = await client.query(
        `UPDATE bug_reports
         SET assignee_id = $1,
             updated_at = CURRENT_TIMESTAMP
         WHERE bug_id = $2
         RETURNING bug_id, assignee_id, status, updated_at`,
        [assigneeId, id]
      );

      await client.query("COMMIT");
      inTransaction = false;

      return res.status(200).json({
        message: "Bug assignment updated successfully",
        bug: result.rows[0],
      });

    } catch (error) {
      if (inTransaction) {
        await rollback(client).catch(() => {});
      }

      console.error("Assign bug error:", error.message);

      return sendError(
        res, 500, "INTERNAL_ERROR",
        "Failed to update bug assignment"
      );

    } finally {
      client.release();
    }
  }
);

// --------------------------------------------------
// PATCH /api/bugs/:id/status
// Change bug status and write history atomically.
// --------------------------------------------------

router.patch(
  "/:id/status",
  requireAuth,
  async (req, res) => {
    const { id } = req.params;
    const { status, change_note } = req.body || {};

    if (!UUID_PATTERN.test(id)) {
      return sendError(
        res, 400, "INVALID_BUG_ID", "Invalid bug ID"
      );
    }

    if (
      !status ||
      typeof status !== "string" ||
      !Object.prototype.hasOwnProperty.call(
        ALLOWED_TRANSITIONS, status
      )
    ) {
      return sendError(
        res, 400, "INVALID_STATUS", "Invalid bug status"
      );
    }

    if (
      change_note !== undefined &&
      (
        typeof change_note !== "string" ||
        change_note.trim().length > 500
      )
    ) {
      return sendError(
        res, 400, "INVALID_CHANGE_NOTE",
        "Change note must not exceed 500 characters"
      );
    }
    // A reason is required when reopening a bug.
if (
  status === "REOPENED" &&
  (
    typeof change_note !== "string" ||
    change_note.trim().length === 0
  )
) {
  return sendError(
    res, 400, "CHANGE_NOTE_REQUIRED",
    "A change note is required when reopening a bug"
  );
}

    const client = await pool.connect();
    let inTransaction = false;

    try {
      await client.query("BEGIN");
      inTransaction = true;

      const bugResult = await client.query(
        `SELECT bug_id, status, assignee_id, reporter_id
         FROM bug_reports
         WHERE bug_id = $1
         FOR UPDATE`,
        [id]
      );

      if (bugResult.rows.length === 0) {
        await rollback(client);
        inTransaction = false;

        return sendError(
          res, 404, "BUG_NOT_FOUND", "Bug report not found"
        );
      }

      const bug = bugResult.rows[0];
      const oldStatus = bug.status;

      // Enforce the state machine.
      const allowedNext =
        ALLOWED_TRANSITIONS[oldStatus] || [];

      if (!allowedNext.includes(status)) {
        await rollback(client);
        inTransaction = false;

        return sendError(
          res, 409, "INVALID_STATUS_TRANSITION",
          `Cannot change status from ${oldStatus} to ${status}`
        );
      }

      // ADMIN can perform any valid transition.
      let permitted = req.user.role === "ADMIN";

      if (
        req.user.role === "DEVELOPER" &&
        ["IN_PROGRESS", "RETESTING"].includes(status) &&
        bug.assignee_id === req.user.user_id
      ) {
        permitted = true;
      }

     if (
  req.user.role === "TESTER" &&
  oldStatus === "RETESTING" &&
  ["CLOSED", "REOPENED"].includes(status) &&
  bug.reporter_id === req.user.user_id
) {
  permitted = true;
}
      if (!permitted) {
        await rollback(client);
        inTransaction = false;

        return sendError(
          res, 403, "FORBIDDEN",
          "You are not authorized to perform this transition"
        );
      }

      const note =
        typeof change_note === "string"
          ? change_note.trim() || null
          : null;
  
const updated = await client.query(
  `UPDATE bug_reports
   SET status = $1,
       updated_at = CURRENT_TIMESTAMP,
       closed_at = CASE
         WHEN $3::boolean THEN CURRENT_TIMESTAMP
         ELSE NULL
       END
   WHERE bug_id = $2
   RETURNING bug_id, status, updated_at, closed_at`,
  [status, id, status === "CLOSED"]
);


      await client.query(
        `INSERT INTO bug_status_history (
           bug_id,
           changed_by,
           old_status,
           new_status,
           change_note
         )
         VALUES ($1, $2, $3, $4, $5)`,
        [
          id,
          req.user.user_id,
          oldStatus,
          status,
          note,
        ]
      );

      await client.query("COMMIT");
      inTransaction = false;

      return res.status(200).json({
        message: "Bug status updated successfully",
        bug: updated.rows[0],
        transition: {
          old_status: oldStatus,
          new_status: status,
        },
      });

    } catch (error) {
      if (inTransaction) {
        await rollback(client).catch(() => {});
      }

      console.error("Update bug status error:", error.message);

      return sendError(
        res, 500, "INTERNAL_ERROR",
        "Failed to update bug status"
      );

    } finally {
      client.release();
    }
  }
);

// --------------------------------------------------
// GET /api/bugs/:id/history
// Retrieve status history.
// --------------------------------------------------

router.get(
  "/:id/history",
  requireAuth,
  async (req, res) => {
    const { id } = req.params;

    if (!UUID_PATTERN.test(id)) {
      return sendError(
        res, 400, "INVALID_BUG_ID", "Invalid bug ID"
      );
    }

    try {
      const bugResult = await pool.query(
        "SELECT bug_id FROM bug_reports WHERE bug_id = $1",
        [id]
      );

      if (bugResult.rows.length === 0) {
        return sendError(
          res, 404, "BUG_NOT_FOUND", "Bug report not found"
        );
      }

      const result = await pool.query(
        `SELECT
           h.history_id,
           h.old_status,
           h.new_status,
           h.change_note,
           h.created_at,
           h.changed_by,
           u.display_name AS changed_by_name
         FROM bug_status_history h
         INNER JOIN users u
           ON u.user_id = h.changed_by
         WHERE h.bug_id = $1
         ORDER BY h.created_at ASC`,
        [id]
      );

      return res.status(200).json({
        count: result.rows.length,
        history: result.rows,
      });

    } catch (error) {
      console.error("Get bug history error:", error.message);

      return sendError(
        res, 500, "INTERNAL_ERROR",
        "Failed to retrieve bug history"
      );
    }
  }
);

// --------------------------------------------------
// GET /api/bugs/:id/comments
// --------------------------------------------------

router.get(
  "/:id/comments",
  requireAuth,
  async (req, res) => {
    const { id } = req.params;

    if (!UUID_PATTERN.test(id)) {
      return sendError(
        res, 400, "INVALID_BUG_ID", "Invalid bug ID"
      );
    }

    try {
      const result = await pool.query(
        `SELECT
           c.comment_id,
           c.bug_id,
           c.author_id,
           u.display_name AS author_name,
           c.content,
           c.created_at
         FROM bug_comments c
         INNER JOIN users u
           ON u.user_id = c.author_id
         WHERE c.bug_id = $1
         ORDER BY c.created_at ASC`,
        [id]
      );

      return res.status(200).json({
        count: result.rows.length,
        comments: result.rows,
      });

    } catch (error) {
      console.error("Get comments error:", error.message);

      return sendError(
        res, 500, "INTERNAL_ERROR",
        "Failed to retrieve comments"
      );
    }
  }
);

// --------------------------------------------------
// POST /api/bugs/:id/comments
// Any authenticated user can add a comment.
// --------------------------------------------------

router.post(
  "/:id/comments",
  requireAuth,
  async (req, res) => {
    const { id } = req.params;
    const content = req.body?.content;

    if (!UUID_PATTERN.test(id)) {
      return sendError(
        res, 400, "INVALID_BUG_ID", "Invalid bug ID"
      );
    }

    if (
      typeof content !== "string" ||
      content.trim().length < 1 ||
      content.trim().length > 2000
    ) {
      return sendError(
        res, 400, "INVALID_COMMENT",
        "Comment must contain 1–2000 characters"
      );
    }

    try {
      const result = await pool.query(
        `INSERT INTO bug_comments (
           bug_id,
           author_id,
           content
         )
         SELECT $1, $2, $3
         WHERE EXISTS (
           SELECT 1 FROM bug_reports
           WHERE bug_id = $1
         )
         RETURNING
           comment_id,
           bug_id,
           author_id,
           content,
           created_at`,
        [id, req.user.user_id, content.trim()]
      );

      if (result.rows.length === 0) {
        return sendError(
          res, 404, "BUG_NOT_FOUND", "Bug report not found"
        );
      }

      return res.status(201).json({
        message: "Comment created successfully",
        comment: {
          ...result.rows[0],
          author_name: req.user.display_name,
        },
      });

    } catch (error) {
      console.error("Create comment error:", error.message);

      return sendError(
        res, 500, "INTERNAL_ERROR",
        "Failed to create comment"
      );
    }
  }
);

module.exports = router;
