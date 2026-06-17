import "dotenv/config";
import pkg from "pg";

const { Pool } = pkg;

const dbUrl = process.env.DATABASE_URL;
if (!dbUrl) throw new Error("DATABASE_URL is required in .env");

const pool = new Pool({
  connectionString: dbUrl,
  ssl: (dbUrl.includes("neon.tech") || dbUrl.includes("supabase")) ? { rejectUnauthorized: false } : false,
});

async function resetDb() {
  const client = await pool.connect();
  try {
    await client.query("DROP TABLE IF EXISTS knowledge_chunks CASCADE");
    await client.query("DROP TABLE IF EXISTS messages CASCADE");
    await client.query("DROP TABLE IF EXISTS conversations CASCADE");
    console.log("Database reset successfully. Run 'npm run seed' to re-seed.");
  } finally {
    client.release();
    await pool.end();
  }
}

resetDb().catch((err) => {
  console.error("Reset failed:", err);
  process.exit(1);
});
