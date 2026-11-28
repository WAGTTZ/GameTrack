const { Pool } = require("pg");
const fs = require("fs");
const path = require("path");

const requiredVariables = [
  "DB_HOST",
  "DB_PORT",
  "DB_NAME",
  "DB_USER",
  "DB_PASSWORD",
];

const missingVariables = requiredVariables.filter(
  (name) => !process.env[name]
);

if (missingVariables.length > 0) {
  throw new Error(
    `Missing database environment variables: ${missingVariables.join(", ")}`
  );
}

const certificatePath = path.join(
  __dirname,
  "..",
  "certs",
  "supabase-root.crt"
);

const caCertificate = fs.readFileSync(
  certificatePath,
  "utf8"
);

const pool = new Pool({
  host: process.env.DB_HOST,
  port: Number(process.env.DB_PORT),
  database: process.env.DB_NAME,
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,

  ssl: {
    ca: caCertificate,
    rejectUnauthorized: true,
  },

  connectionTimeoutMillis: 10000,
  max: 5,
});

pool.on("error", (error) => {
  console.error(
    "Unexpected PostgreSQL connection error:",
    error.message
  );
});

module.exports = { pool };