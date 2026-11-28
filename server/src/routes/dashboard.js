const express = require("express");
const { pool } = require("../db");
const { requireAuth } = require("../middleware/auth");

const router = express.Router();

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function sendError(res, status, code, message) {
  return res.status(status).json({
    error: { code, message },
  });
}

// GET /api/dashboard/summary
// Returns full-database statistics for active projects and the five
// most recently updated bug reports. An optional project_id narrows scope.
router.get("/summary", requireAuth, async (req, res) => {
  const projectId = req.query.project_id;

  if (
    projectId !== undefined &&
    (typeof projectId !== "string" || !UUID_PATTERN.test(projectId))
  ) {
    return sendError(
      res,
      400,
      "INVALID_PROJECT_ID",
      "Invalid project ID"
    );
  }

  try {
    if (projectId) {
      const projectResult = await pool.query(
        `SELECT project_id
         FROM game_projects
         WHERE project_id = $1
           AND is_active = TRUE`,
        [projectId]
      );

      if (projectResult.rows.length === 0) {
        return sendError(
          res,
          404,
          "PROJECT_NOT_FOUND",
          "Active project not found"
        );
      }
    }

    const filterValues = [projectId || null];
    const filterSql = `
      p.is_active = TRUE
      AND ($1::uuid IS NULL OR b.project_id = $1::uuid)
    `;

    const summaryResult = await pool.query(
      `SELECT
         COUNT(*)::integer AS total_bugs,
         COUNT(*) FILTER (WHERE b.status = 'NEW')::integer AS status_new,
         COUNT(*) FILTER (WHERE b.status = 'IN_PROGRESS')::integer AS status_in_progress,
         COUNT(*) FILTER (WHERE b.status = 'RETESTING')::integer AS status_retesting,
         COUNT(*) FILTER (WHERE b.status = 'CLOSED')::integer AS status_closed,
         COUNT(*) FILTER (WHERE b.status = 'REOPENED')::integer AS status_reopened,
         COUNT(*) FILTER (WHERE b.severity = 'CRITICAL')::integer AS severity_critical,
         COUNT(*) FILTER (WHERE b.severity = 'HIGH')::integer AS severity_high,
         COUNT(*) FILTER (WHERE b.severity = 'MEDIUM')::integer AS severity_medium,
         COUNT(*) FILTER (WHERE b.severity = 'LOW')::integer AS severity_low
       FROM bug_reports b
       INNER JOIN game_projects p
         ON p.project_id = b.project_id
       WHERE ${filterSql}`,
      filterValues
    );

    const recentResult = await pool.query(
      `SELECT
         b.bug_id,
         b.project_id,
         p.project_key,
         p.name AS project_name,
         b.reporter_id,
         reporter.display_name AS reporter_name,
         b.assignee_id,
         assignee.display_name AS assignee_name,
         b.title,
         b.severity,
         b.status,
         b.platform,
         b.build_version,
         b.created_at,
         b.updated_at,
         b.closed_at
       FROM bug_reports b
       INNER JOIN game_projects p
         ON p.project_id = b.project_id
       INNER JOIN users reporter
         ON reporter.user_id = b.reporter_id
       LEFT JOIN users assignee
         ON assignee.user_id = b.assignee_id
       WHERE ${filterSql}
       ORDER BY b.updated_at DESC, b.created_at DESC
       LIMIT 5`,
      filterValues
    );

    const row = summaryResult.rows[0];
    const statusCounts = {
      NEW: Number(row.status_new),
      IN_PROGRESS: Number(row.status_in_progress),
      RETESTING: Number(row.status_retesting),
      CLOSED: Number(row.status_closed),
      REOPENED: Number(row.status_reopened),
    };

    const summary = {
      totalBugs: Number(row.total_bugs),
      statusCounts,
      severityCounts: {
        CRITICAL: Number(row.severity_critical),
        HIGH: Number(row.severity_high),
        MEDIUM: Number(row.severity_medium),
        LOW: Number(row.severity_low),
      },
      openCount: statusCounts.NEW + statusCounts.REOPENED,
      inProgressCount:
        statusCounts.IN_PROGRESS + statusCounts.RETESTING,
      closedCount: statusCounts.CLOSED,
    };

    return res.status(200).json({
      summary,
      recentItems: recentResult.rows,
    });
  } catch (error) {
    console.error("Get dashboard summary error:", error.message);

    return sendError(
      res,
      500,
      "INTERNAL_ERROR",
      "Failed to retrieve dashboard summary"
    );
  }
});

module.exports = router;
