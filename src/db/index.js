import "dotenv/config";
import { drizzle } from "drizzle-orm/node-postgres";
import pkg from "pg";

const { Pool } = pkg;

const dbUrl = process.env.DATABASE_URL || "";
const isExternal =
  dbUrl.includes("neon.tech") ||
  dbUrl.includes("supabase") ||
  dbUrl.includes("sslmode=require");

const pool = new Pool({
  connectionString: dbUrl,
  ssl: isExternal ? { rejectUnauthorized: false } : false,
});

export const db = drizzle(pool);
