import { readdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { pool } from "./pool.js";

export async function runMigrations(): Promise<void> {
    await pool.query(`CREATE TABLE IF NOT EXISTS chat_schema_migrations (
        name VARCHAR(255) PRIMARY KEY,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`);
    const directory = fileURLToPath(new URL("./migrations/", import.meta.url));
    const migrations = (await readdir(directory)).filter((name) => /^\d+_.*\.sql$/.test(name)).sort();
    for (const name of migrations) {
        const applied = await pool.query(
            "SELECT 1 FROM chat_schema_migrations WHERE name = $1",
            [name],
        );
        if (applied.rowCount) continue;
        const sql = await readFile(new URL(`./migrations/${name}`, import.meta.url), "utf8");
        const client = await pool.connect();
        try {
            await client.query("BEGIN");
            await client.query(sql);
            await client.query("INSERT INTO chat_schema_migrations(name) VALUES ($1)", [name]);
            await client.query("COMMIT");
        } catch (error) {
            await client.query("ROLLBACK");
            throw new Error(`Could not apply Chat migration ${name}`, { cause: error });
        } finally {
            client.release();
        }
    }
}
