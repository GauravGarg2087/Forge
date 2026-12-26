import pg from "pg";

const { Pool } = pg;

if (!process.env.DATABASE_URL) {
    throw new Error("DATABASE_URL is not configured");
}

export const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
});

export async function query<T extends pg.QueryResultRow = pg.QueryResultRow>(
    text: string,
    params: unknown[] = []
): Promise<pg.QueryResult<T>> {
    return pool.query<T>(text, params);
}

export async function testDatabaseConnection(): Promise<void> {
    const result = await query("SELECT NOW() AS current_time");
    console.log("Connected to Chat database:", result.rows[0]?.current_time);
}
