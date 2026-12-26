import "dotenv/config";
import express from "express";
import { createServer } from "node:http";
import { pool, testDatabaseConnection } from "./database/pool.js";
import { startMemberConsumer } from "./events/memberConsumer.js";
import channelRoutes from "./routes/channelRoutes.js";
import messageRoutes from "./routes/messageRoutes.js";
import { setupWebSocketServer } from "./websocket/websocketServer.js";
const app = express();
const server = createServer(app);

app.use(express.json());
app.use("/channels", channelRoutes);
app.use("/channels", messageRoutes);
app.get("/health", (_req, res) => {
    res.json({
        service: "chat",
        status: "healthy",
    });
});

const PORT = Number(process.env.PORT) || 8082;

async function startServer(): Promise<void> {
    try {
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
