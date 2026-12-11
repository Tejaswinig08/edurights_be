import express from "express";
import cors from "cors";
import helmet from "helmet";
import cookieParser from "cookie-parser";
import rateLimit from "express-rate-limit";
import mongoose from "mongoose";

import authRoutes from "./routes/authRoutes.js";
import moduleRoutes from "./routes/moduleRoutes.js";
import knowledgeRoutes from "./routes/knowledgeRoutes.js";
import feedbackRoutes from "./routes/feedbackRoutes.js";
import adminRoutes from "./routes/adminRoutes.js";

const app = express();

// Trust the single immediate reverse proxy hop (e.g., Render/Railway) for accurate client IP rate limiting
app.set("trust proxy", 1);

/* ==============================
   SECURITY
============================== */

app.use(helmet());


/* ==============================
   CORS
============================== */

const buildAllowedOrigins = () => {
  const origins = new Set();
  if (process.env.CLIENT_URL) {
    process.env.CLIENT_URL.split(",").forEach((u) => {
      const trimmed = u.trim().replace(/\/+$/, "");
      if (trimmed) origins.add(trimmed);
    });
  }
  if (process.env.NODE_ENV !== "production") {
    origins.add("http://localhost:5173");
    origins.add("http://127.0.0.1:5173");
  }
  return origins;
};

app.use(
  cors({
    origin: (origin, callback) => {
      if (!origin) return callback(null, true);
      const allowed = buildAllowedOrigins();
      if (allowed.has(origin)) return callback(null, true);
      return callback(null, false);
    },
    credentials: true,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization", "X-Requested-With"],
  })
);



/* ==============================
   BODY PARSER
============================== */

// Allow larger JSON payloads strictly for authenticated admin module/badge management
app.use("/api/admin", express.json({ limit: "1mb" }));
app.use("/api/admin", express.urlencoded({ extended: true, limit: "1mb" }));

app.use(
  express.json({
    limit: "50kb",
  })
);

app.use(
  express.urlencoded({
    extended: true,
    limit: "50kb",
  })
);


/* ==============================
   COOKIES
============================== */

app.use(cookieParser());


/* ==============================
   GENERAL RATE LIMIT
============================== */

const generalLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,

  limit: 200,

  standardHeaders: true,

  legacyHeaders: false,

  message: {
    success: false,
    message:
      "Too many requests. Please try again later.",
  },
});

app.use(generalLimiter);


/* ==============================
   HEALTH CHECK
============================== */

app.get(
  "/api/health",
  (req, res) => {
    res.status(200).json({
      success: true,
      message: "EduRights API is running",
    });
  }
);


/* ==============================
   DB READINESS CHECK
============================== */

app.use((req, res, next) => {
  if (req.path === "/api/health" || req.path === "/") {
    return next();
  }
  if (mongoose.connection.readyState !== 1) {
    return res.status(503).json({
      success: false,
      message: "Database connection is establishing. Please try again in a few moments.",
    });
  }
  next();
});


/* ==============================
   ROUTES
============================== */

app.use("/api/auth", authRoutes);
app.use("/api/modules", moduleRoutes);
app.use("/api/knowledge", knowledgeRoutes);
app.use("/api/feedback", feedbackRoutes);
app.use("/api/admin", adminRoutes);


/* ==============================
   ROOT ROUTE
============================== */

app.get(
  "/",
  (req, res) => {
    res.status(200).json({
      success: true,
      message: "Welcome to EduRights API",
    });
  }
);


/* ==============================
   404 HANDLER
============================== */

app.use(
  (req, res) => {
    res.status(404).json({
      success: false,
      message: "Route not found",
    });
  }
);


export default app;
