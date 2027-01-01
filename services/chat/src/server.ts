import "dotenv/config";
import { createServer } from "node:http";
import { pool, testDatabaseConnection } from "./database/pool.js";
import { runMigrations } from "./database/migrate.js";
import { startMemberConsumer } from "./events/memberConsumer.js";
import { setupWebSocketServer } from "./websocket/websocketServer.js";
import { app } from "./app.js";
const server = createServer(app);

const PORT = Number(process.env.PORT) || 8082;

async function startServer(): Promise<void> {
    try {
        await runMigrations();
        await testDatabaseConnection();
        await startMemberConsumer();
	setupWebSocketServer(server);
        server.listen(PORT, () => {
            console.log(`Chat service running on port ${PORT}`);
        });
    } catch (error) {
        console.error("Failed to start Chat service:", error);
        process.exit(1);
    }
}

async function shutdown(): Promise<void> {
    console.log("Shutting down Chat service...");

    server.close(async () => {
        await pool.end();
        process.exit(0);
    });
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

startServer();
