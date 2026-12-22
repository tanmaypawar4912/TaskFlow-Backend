import workspace from "./workspace";

import express from "express";
import cors from "cors";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import cookieParser from "cookie-parser";
import morgan from "morgan";
import authRoutes from "./routes/authRoutes";
import userRoutes from "./routes/userRoutes";
import taskRoutes from "./routes/taskRoutes";

const app = express();

app.disable("x-powered-by");
if (process.env.TRUST_PROXY_HOPS)
  app.set("trust proxy", Number(process.env.TRUST_PROXY_HOPS));
app.use(helmet());

app.use((req, res, next) => {
  if (
    !["GET", "HEAD", "OPTIONS"].includes(req.method) &&
    req.headers.origin &&
    req.headers.origin !== (process.env.CLIENT_URL || "http://localhost:5173")
  )
    return res.sendStatus(403);
  next();
});
app.use(
  cors({
    origin: process.env.CLIENT_URL || "http://localhost:5173",
    credentials: true,
    exposedHeaders: ["Retry-After", "RateLimit"],
  }),
);
// Keep session checks independent of navigation and background reads.
const bucket = (limit: number, windowMs: number) => rateLimit({
  windowMs, limit, standardHeaders: "draft-8", legacyHeaders: false,
  message: {success:false, message:"Request limit reached. Wait before retrying."},
});
const sessionReads = bucket(30, 60000);
const workspaceReads = bucket(90, 60000);
const general = bucket(150, 15 * 60000);
const readPaths = new Set(["/workspace","/workspace/inbox","/tasks","/users/preferences"]);
app.use("/api", (req, res, next) => {
  const path=req.path.toLowerCase().replace(/\/+$/, "");
  if(req.method==="GET"){
    if(path==="/auth/me") return sessionReads(req,res,next);
    if(readPaths.has(path)) return workspaceReads(req,res,next);
  }
  return general(req,res,next);
});
app.use(express.json({ limit: "20kb" }));
app.use(express.urlencoded({ extended: true, limit: "20kb" }));
app.use(cookieParser());
app.use(morgan(":method :status :response-time ms"));
app.get("/api/health", (_req, res) =>
  res.json({ success: true, message: "TaskFlow API is healthy" }),
);
app.use("/api/workspace", workspace);
import { push } from "./Push";
app.use("/api/push", push);
app.use("/api/auth", authRoutes);
app.use("/api/users", userRoutes);
app.use("/api/tasks", taskRoutes);
app.use(
  (
    err: any,
    _req: express.Request,
    res: express.Response,
    _next: express.NextFunction,
  ) => {
    console.error("Unhandled error", err.name);
    res.status(500).json({ success: false, message: "Something went wrong" });
  },
);
export default app;
