
const express = require("express");
const { pool } = require("../db");
const { requireAuth } = require("../middleware/auth");

const router = express.Router();

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const PLATFORMS = [
  "PC",
  "ANDROID",
  "IOS",
  "CONSOLE",
  "OTHER",
];

const SEVERITIES = [
  "CRITICAL",
  "HIGH",
  "MEDIUM",
  "LOW",
];

function sendError(res, status, code, message, fieldErrors) {
  const error = { code, message };

  if (fieldErrors) {
    error.fieldErrors = fieldErrors;
  }

  return res.status(status).json({ error });
}

function validateBug(body) {
  const errors = {};
  const data = {};

  const allowedFields = [
    "project_id",
    "title",
    "description",
    "steps_to_reproduce",
    "expected_result",
    "actual_result",
    "platform",
    "build_version",
    "severity",
  ];

  if (
    !body ||
    typeof body !== "object" ||
    Array.isArray(body)
  ) {
    return {
      data,
      errors: { body: "Invalid request body" },
    };
  }

  const unexpectedFields = Object.keys(body).filter(
    key => !allowedFields.includes(key)
  );

  if (unexpectedFields.length > 0) {
    errors.body = "Request contains unsupported fields";
  }

  // Project ID
  if (
    typeof body.project_id !== "string" ||
    !UUID_PATTERN.test(body.project_id)
  ) {
    errors.project_id = "Invalid project ID";
  } else {
    data.project_id = body.project_id;
  }

  // Title
  if (typeof body.title !== "string") {
    errors.title = "Title must be text";
  } else {
    data.title = body.title.trim();

    if (data.title.length < 5 || data.title.length > 120) {
      errors.title = "Title must contain 5–120 characters";
    }
  }

  // Description
  if (typeof body.description !== "string") {
    errors.description = "Description must be text";
  } else {
    data.description = body.description.trim();

    if (
      data.description.length < 20 ||
      data.description.length > 3000
    ) {
      errors.description =
        "Description must contain 20–3000 characters";
    }
  }

  // Reproduction steps
  if (typeof body.steps_to_reproduce !== "string") {
    errors.steps_to_reproduce =
      "Reproduction steps must be text";
  } else {
    data.steps_to_reproduce =
      body.steps_to_reproduce.trim();

    if (
      data.steps_to_reproduce.length < 10 ||
      data.steps_to_reproduce.length > 3000
    ) {
      errors.steps_to_reproduce =
        "Reproduction steps must contain 10–3000 characters";
    }
  }

  // Expected result
  if (typeof body.expected_result !== "string") {
    errors.expected_result =
      "Expected result must be text";
  } else {
    data.expected_result = body.expected_result.trim();

    if (
      data.expected_result.length < 5 ||
      data.expected_result.length > 1000
    ) {
      errors.expected_result =
        "Expected result must contain 5–1000 characters";
    }
  }

  // Actual result
  if (typeof body.actual_result !== "string") {
    errors.actual_result = "Actual result must be text";
  } else {
    data.actual_result = body.actual_result.trim();

    if (
      data.actual_result.length < 5 ||
      data.actual_result.length > 1000
    ) {
      errors.actual_result =
        "Actual result must contain 5–1000 characters";
    }
  }

  // Platform
  if (
    typeof body.platform !== "string" ||
    !PLATFORMS.includes(body.platform)
  ) {
    errors.platform = "Unsupported platform";
  } else {
    data.platform = body.platform;
  }

  // Build version
  if (typeof body.build_version !== "string") {
    errors.build_version = "Build version must be text";
  } else {
    data.build_version = body.build_version.trim();

    if (
      data.build_version.length < 1 ||
      data.build_version.length > 40
    ) {
      errors.build_version =
        "Build version must contain 1–40 characters";
    }
  }

  // Severity
  if (
    typeof body.severity !== "string" ||
    !SEVERITIES.includes(body.severity)
  ) {
    errors.severity = "Unsupported severity";
  } else {
    data.severity = body.severity;
  }

  return { data, errors };
}

// GET /api/bugs
// Supports filtering, keyword search and pagination.
router.get("/", requireAuth, async (req, res) => {
  const {
    project_id,
    status,
    severity,
    platform,
    search,
  } = req.query;

  const statuses = [
    "NEW",
    "IN_PROGRESS",
    "RETESTING",
    "CLOSED",
    "REOPENED",
  ];

  const severities = [
    "CRITICAL",
    "HIGH",
    "MEDIUM",
    "LOW",
  ];

  const platforms = [
    "PC",
    "ANDROID",
    "IOS",
    "CONSOLE",
    "OTHER",
  ];

  const page = Number(req.query.page ?? 1);
  const limit = Number(req.query.limit ?? 20);

  if (
    !Number.isInteger(page) ||
    page < 1 ||
    !Number.isInteger(limit) ||
    limit < 1 ||
    limit > 100
  ) {
    return sendError(
      res,
      400,
      "INVALID_PAGINATION",
      "Page must be positive and limit must be between 1 and 100"
    );
  }

  if (
    project_id &&
    !UUID_PATTERN.test(project_id)
  ) {
    return sendError(
      res,
      400,
      "INVALID_PROJECT_ID",
      "Invalid project ID"
    );
  }

  if (status && !statuses.includes(status)) {
    return sendError(
      res,
      400,
      "INVALID_STATUS",
      "Unsupported bug status"
    );
  }

  if (severity && !severities.includes(severity)) {
    return sendError(
      res,
      400,
      "INVALID_SEVERITY",
      "Unsupported severity"
    );
  }

  if (platform && !platforms.includes(platform)) {
    return sendError(
      res,
      400,
      "INVALID_PLATFORM",
      "Unsupported platform"
    );
  }

  if (
    search !== undefined &&
    (
      typeof search !== "string" ||
      search.trim().length < 2 ||
      search.trim().length > 100
    )
  ) {
    return sendError(
      res,
      400,
      "INVALID_SEARCH",
      "Search must contain 2–100 characters"
    );
  }

  const conditions = [];
  const values = [];

  function addFilter(column, value) {
    values.push(value);
    conditions.push(
      `${column} = $${values.length}`
    );
  }

  if (project_id) {
    addFilter("b.project_id", project_id);
  }

  if (status) {
    addFilter("b.status", status);
  }

  if (severity) {
    addFilter("b.severity", severity);
  }

  if (platform) {
    addFilter("b.platform", platform);
  }

  if (search) {
    values.push(`%${search.trim()}%`);

    conditions.push(
      `(b.title ILIKE $${values.length}
        OR b.description ILIKE $${values.length})`
    );
  }

  const whereClause = conditions.length
    ? `WHERE ${conditions.join(" AND ")}`
    : "";

  const offset = (page - 1) * limit;

    try {
    const listValues = [
      ...values,
      limit,
      offset,
    ];

    const result = await pool.query(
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
         b.closed_at,
         CAST(COUNT(*) OVER() AS INTEGER) AS total
       FROM bug_reports b
       INNER JOIN game_projects p
         ON p.project_id = b.project_id
       INNER JOIN users reporter
         ON reporter.user_id = b.reporter_id
       LEFT JOIN users assignee
         ON assignee.user_id = b.assignee_id
       ${whereClause}
       ORDER BY b.updated_at DESC
       LIMIT $${values.length + 1}
       OFFSET $${values.length + 2}`,
      listValues
    );

    let total;

    if (result.rows.length > 0) {
      total = result.rows[0].total;
    } else {
      // Empty page fallback: preserve the correct total count.
      const countResult = await pool.query(
        `SELECT COUNT(*)::integer AS total
         FROM bug_reports b
         ${whereClause}`,
        values
      );

      total = countResult.rows[0].total;
    }

    // Remove the internal total field from individual bug objects.
    const bugs = result.rows.map(
      ({ total: _total, ...bug }) => bug
    );

    return res.status(200).json({
      count: bugs.length,
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
      bugs,
    });

  } catch (error) {
    console.error("Get bugs error:", error.message);

    return sendError(
      res,
      500,
      "INTERNAL_ERROR",
      "Failed to retrieve bug reports"
    );
  }
});




// GET /api/bugs/:id
router.get("/:id", requireAuth, async (req, res) => {
  const { id } = req.params;

  if (!UUID_PATTERN.test(id)) {
    return sendError(
      res,
      400,
      "INVALID_BUG_ID",
      "Invalid bug ID"
    );
  }

  try {
    const result = await pool.query(
      `SELECT
         b.*,
         p.project_key,
         p.name AS project_name,
         reporter.display_name AS reporter_name,
         assignee.display_name AS assignee_name
       FROM bug_reports b
       INNER JOIN game_projects p
         ON p.project_id = b.project_id
       INNER JOIN users reporter
         ON reporter.user_id = b.reporter_id
       LEFT JOIN users assignee
         ON assignee.user_id = b.assignee_id
       WHERE b.bug_id = $1`,
      [id]
    );

    if (result.rows.length === 0) {
      return sendError(
        res,
        404,
        "BUG_NOT_FOUND",
        "Bug report not found"
      );
    }

    return res.status(200).json({
      bug: result.rows[0],
    });

  } catch (error) {
    console.error("Get bug detail error:", error.message);

    return sendError(
      res,
      500,
      "INTERNAL_ERROR",
      "Failed to retrieve bug details"
    );
  }
});
// --------------------------------------------------
// PATCH /api/bugs/:id
// Update bug report content.
// Only the original reporter or ADMIN may edit.
// --------------------------------------------------

router.patch("/:id", requireAuth, async (req, res) => {
  const { id } = req.params;

  if (!UUID_PATTERN.test(id)) {
    return sendError(
      res, 400, "INVALID_BUG_ID", "Invalid bug ID"
    );
  }

  const allowedFields = [
    "title",
    "description",
    "steps_to_reproduce",
    "expected_result",
    "actual_result",
    "platform",
    "build_version",
    "severity",
  ];

  if (
    !req.body ||
    typeof req.body !== "object" ||
    Array.isArray(req.body)
  ) {
    return sendError(
      res, 400, "INVALID_BODY",
      "Request body must be an object"
    );
  }

  const submittedFields = Object.keys(req.body);

  if (submittedFields.length === 0) {
    return sendError(
      res, 400, "EMPTY_UPDATE",
      "At least one editable field is required"
    );
  }

  const unsupportedFields = submittedFields.filter(
    field => !allowedFields.includes(field)
  );

  if (unsupportedFields.length > 0) {
    return sendError(
      res, 400, "UNSUPPORTED_FIELDS",
      "Request contains unsupported fields"
    );
  }

  const fieldRules = {
    title: [5, 120],
    description: [20, 3000],
    steps_to_reproduce: [10, 3000],
    expected_result: [5, 1000],
    actual_result: [5, 1000],
    build_version: [1, 40],
  };

  const platforms = [
    "PC", "ANDROID", "IOS", "CONSOLE", "OTHER"
  ];

  const severities = [
    "CRITICAL", "HIGH", "MEDIUM", "LOW"
  ];

  const data = {};
  const fieldErrors = {};

  for (const field of submittedFields) {
    const value = req.body[field];

    if (field === "platform") {
      if (
        typeof value !== "string" ||
        !platforms.includes(value)
      ) {
        fieldErrors.platform = "Unsupported platform";
      } else {
        data.platform = value;
      }

      continue;
    }

    if (field === "severity") {
      if (
        typeof value !== "string" ||
        !severities.includes(value)
      ) {
        fieldErrors.severity = "Unsupported severity";
      } else {
        data.severity = value;
      }

      continue;
    }

    if (typeof value !== "string") {
      fieldErrors[field] = "Value must be text";
      continue;
    }

    const normalized = value.trim();
    const [min, max] = fieldRules[field];

    if (
      normalized.length < min ||
      normalized.length > max
    ) {
      fieldErrors[field] =
        `Must contain ${min}–${max} characters`;
    } else {
      data[field] = normalized;
    }
  }

  if (Object.keys(fieldErrors).length > 0) {
    return sendError(
      res, 400, "VALIDATION_ERROR",
      "Please check the submitted fields",
      fieldErrors
    );
  }

  const client = await pool.connect();
  let transactionStarted = false;

  try {
    await client.query("BEGIN");
    transactionStarted = true;

    // Lock the bug row before checking permission and updating.
    const bugResult = await client.query(
      `SELECT bug_id, reporter_id
       FROM bug_reports
       WHERE bug_id = $1
       FOR UPDATE`,
      [id]
    );

    if (bugResult.rows.length === 0) {
      await client.query("ROLLBACK");
      transactionStarted = false;

      return sendError(
        res, 404, "BUG_NOT_FOUND",
        "Bug report not found"
      );
    }

    const bug = bugResult.rows[0];

    // Only ADMIN or the original reporter may edit.
    const permitted =
      req.user.role === "ADMIN" ||
      bug.reporter_id === req.user.user_id;

    if (!permitted) {
      await client.query("ROLLBACK");
      transactionStarted = false;

      return sendError(
        res, 403, "FORBIDDEN",
        "Only the original reporter or ADMIN may edit this bug"
      );
    }

    // Build a parameterized UPDATE from the fixed allowlist.
    const values = [];
    const assignments = [];

    for (const [field, value] of Object.entries(data)) {
      values.push(value);
      assignments.push(`${field} = $${values.length}`);
    }

    values.push(id);

    const result = await client.query(
      `UPDATE bug_reports
       SET ${assignments.join(", ")},
           updated_at = CURRENT_TIMESTAMP
       WHERE bug_id = $${values.length}
       RETURNING
         bug_id,
         title,
         description,
         steps_to_reproduce,
         expected_result,
         actual_result,
         platform,
         build_version,
         severity,
         updated_at`,
      values
    );

    await client.query("COMMIT");
    transactionStarted = false;

    return res.status(200).json({
      message: "Bug report updated successfully",
      bug: result.rows[0],
    });

  } catch (error) {
    if (transactionStarted) {
      await client.query("ROLLBACK").catch(() => {});
    }

    console.error("Update bug report error:", error.message);

    return sendError(
      res, 500, "INTERNAL_ERROR",
      "Failed to update bug report"
    );

  } finally {
    client.release();
  }
});
// POST /api/bugs
// Create a bug report and its initial status history
router.post("/", requireAuth, async (req, res) => {
  const { data, errors } = validateBug(req.body);

  if (Object.keys(errors).length > 0) {
    return sendError(
      res,
      400,
      "VALIDATION_ERROR",
      "Please check the submitted fields",
      errors
    );
  }

  const client = await pool.connect();
  let transactionStarted = false;

  try {
    await client.query("BEGIN");
    transactionStarted = true;

    // Verify that the project exists and is active.
    const projectResult = await client.query(
      `SELECT project_id, is_active
       FROM game_projects
       WHERE project_id = $1
       FOR SHARE`,
      [data.project_id]
    );

    if (projectResult.rows.length === 0) {
      await client.query("ROLLBACK");
      transactionStarted = false;

      return sendError(
        res,
        404,
        "PROJECT_NOT_FOUND",
        "Project not found"
      );
    }

    if (!projectResult.rows[0].is_active) {
      await client.query("ROLLBACK");
      transactionStarted = false;

      return sendError(
        res,
        409,
        "PROJECT_INACTIVE",
        "Cannot create a bug for an inactive project"
      );
    }

    // The reporter ID must come from the authenticated session.
    const reporterId = req.user.user_id;

    const bugResult = await client.query(
      `INSERT INTO bug_reports (
        project_id,
        reporter_id,
        title,
        description,
        steps_to_reproduce,
        expected_result,
        actual_result,
        platform,
        build_version,
        severity,
        status,
        assignee_id
      )
      VALUES (
        $1, $2, $3, $4, $5,
        $6, $7, $8, $9, $10,
        'NEW', NULL
      )
      RETURNING bug_id, status, created_at`,
      [
        data.project_id,
        reporterId,
        data.title,
        data.description,
        data.steps_to_reproduce,
        data.expected_result,
        data.actual_result,
        data.platform,
        data.build_version,
        data.severity,
      ]
    );

    const bug = bugResult.rows[0];

    // Record the initial status in the same transaction.
    await client.query(
      `INSERT INTO bug_status_history (
        bug_id,
        changed_by,
        old_status,
        new_status,
        change_note
      )
      VALUES ($1, $2, NULL, 'NEW', $3)`,
      [
        bug.bug_id,
        reporterId,
        "Initial bug report created",
      ]
    );

    await client.query("COMMIT");
    transactionStarted = false;

    return res.status(201).json({
      message: "Bug report created successfully",
      bug,
    });

  } catch (error) {
    if (transactionStarted) {
      try {
        await client.query("ROLLBACK");
      } catch (rollbackError) {
        console.error(
          "Transaction rollback failed:",
          rollbackError.message
        );
      }
    }

    console.error("Create bug error:", error.message);

    return sendError(
      res,
      500,
      "INTERNAL_ERROR",
      "Failed to create bug report"
    );

  } finally {
    client.release();
  }
});

module.exports = router;
