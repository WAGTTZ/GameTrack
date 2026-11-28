const path = require("path");
require("dotenv").config();

const express = require("express");
const cors = require("cors");
const cookieParser = require("cookie-parser");

const { pool } = require("./db");
const authRoutes = require("./routes/auth");
const projectRoutes = require("./routes/projects");
const bugRoutes = require("./routes/bugs");
const bugWorkflowRoutes = require("./routes/bug-workflow");
const userRoutes = require("./routes/users");
const adminUserRoutes = require("./routes/admin-users");
const dashboardRoutes = require("./routes/dashboard");
const app = express();
const PORT = Number(process.env.PORT) || 3001;

const frontendOrigin =
  process.env.FRONTEND_URL || "http://localhost:5173";

if (process.env.NODE_ENV !== "production") {
  app.use(
    cors({
      origin: frontendOrigin,
      credentials: true,
    })
  );
}

app.use(express.json({ limit: "1mb" }));
app.use(cookieParser());

// API 健康檢查
app.get("/api/health", (req, res) => {
  res.status(200).json({
    status: "ok",
    service: "gametrack-api",
    timestamp: new Date().toISOString(),
  });
});

// 資料庫健康檢查
app.get("/api/db-health", async (req, res) => {
  const expectedTables = [
    "users",
    "game_projects",
    "bug_reports",
    "bug_comments",
    "bug_status_history",
  ];

  try {
    const result = await pool.query(
      `SELECT table_name
       FROM information_schema.tables
       WHERE table_schema = 'public'
         AND table_name = ANY($1::text[])
       ORDER BY table_name`,
      [expectedTables]
    );

    const existingTables = result.rows.map(
      (row) => row.table_name
    );

    const missingTables = expectedTables.filter(
      (name) => !existingTables.includes(name)
    );

    if (missingTables.length > 0) {
      return res.status(503).json({
        status: "incomplete",
        existingCount: existingTables.length,
        missingTables,
      });
    }

    return res.status(200).json({
      status: "ok",
      database: "connected",
      tablesVerified: existingTables.length,
      tables: existingTables,
    });
  } catch (error) {
    console.error("Database health check failed:", error.message);

    return res.status(503).json({
      status: "error",
      message: "Database connection or query failed",
    });
  }
});


// 會員認證 API
// 會員認證 API
app.use("/api/users", userRoutes);
app.use("/api/admin/users", adminUserRoutes);
app.use("/api/dashboard", dashboardRoutes);

app.use("/api/auth", authRoutes);
app.use("/api/projects", projectRoutes);
app.use("/api/bugs", bugRoutes);
app.use("/api/bugs", bugWorkflowRoutes);
// 未匹配的 API
// 未匹配的 API 回傳 JSON 404
app.use("/api", (req, res) => {
  res.status(404).json({
    error: {
      code: "NOT_FOUND",
      message: "API route not found",
    },
  });
});

// 正式環境提供 Vite 建置後的前端
const frontendDistPath = path.join(__dirname, "..", "..", "dist");

app.use(express.static(frontendDistPath));

// React SPA 路由回退
app.get("/{*splat}", (req, res) => {
  res.sendFile(path.join(frontendDistPath, "index.html"));
});

// 統一處理未預期錯誤
app.use((error, req, res, next) => {
  console.error("Unhandled server error:", error.message);

  if (res.headersSent) {
    return next(error);
  }

  return res.status(500).json({
    error: {
      code: "INTERNAL_ERROR",
      message: "伺服器發生未預期錯誤",
    },
  });
});

app.listen(PORT, "0.0.0.0", () => {
  console.log(`GameTrack server listening on port ${PORT}`);
});
