import express from "express";
import channelRoutes from "./routes/channelRoutes.js";
import messageRoutes from "./routes/messageRoutes.js";
import authRoutes from "./routes/authRoutes.js";
import { authenticate } from "./middleware/auth.js";

export const app = express();

app.use(express.json({ limit: "64kb" }));
app.use("/auth", authenticate, authRoutes);
app.use("/channels", authenticate, channelRoutes);
app.use("/channels", authenticate, messageRoutes);
app.get("/health", (_req, res) => {
    res.json({ service: "chat", status: "healthy" });
});
app.use((error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    const candidateStatus =
        typeof error === "object" && error !== null && "status" in error &&
        typeof error.status === "number" ? error.status : 500;
    const status = candidateStatus >= 400 && candidateStatus <= 599 ? candidateStatus : 500;
    res.status(status).json({
        error: status === 413 ? "Request body is too large"
            : status === 400 ? "Invalid request body"
            : "An internal error occurred",
    });
});