import crypto from "node:crypto";
import jwt from "jsonwebtoken";

const parseExpiryMs = (val, fallbackMs) => {
  if (!val || typeof val !== "string") return fallbackMs;
  const m = val.trim().match(/^(\d+)([smhd])$/i);
  if (!m) return fallbackMs;
  const n = Number(m[1]);
  const unit = m[2].toLowerCase();
  const multipliers = { s: 1000, m: 60 * 1000, h: 3600 * 1000, d: 86400 * 1000 };
  return n * (multipliers[unit] || 1000);
};

/* =========================================
   ACCESS TOKEN (Short-lived: 15m default)
========================================= */

export const generateAccessToken = (user) => {
  return jwt.sign(
    {
      userId: user._id.toString(),
      role: user.role,
      jti: crypto.randomUUID(),
    },
    process.env.JWT_ACCESS_SECRET,
    {
      expiresIn: process.env.ACCESS_TOKEN_EXPIRES_IN || "15m",
    }
  );
};

/* =========================================
   REFRESH TOKEN (Rotating, family-tracked)
========================================= */

export const generateRefreshToken = (user, familyId = crypto.randomUUID(), rememberMe = false) => {
  const expiresIn = rememberMe
    ? process.env.REMEMBER_ME_EXPIRES_IN || "30d"
    : process.env.SHORT_SESSION_EXPIRES_IN || "12h";
  const defaultMs = rememberMe ? 30 * 24 * 60 * 60 * 1000 : 12 * 60 * 60 * 1000;
  const jti = crypto.randomUUID();
  const token = jwt.sign(
    {
      userId: user._id.toString(),
      familyId,
      jti,
      rememberMe: Boolean(rememberMe),
    },
    process.env.JWT_REFRESH_SECRET,
    { expiresIn }
  );
  const expiresAt = new Date(Date.now() + parseExpiryMs(expiresIn, defaultMs));
  return { token, familyId, jti, expiresAt, rememberMe: Boolean(rememberMe) };
};

export const hashToken = (token) =>
  crypto.createHash("sha256").update(String(token || "")).digest("hex");

export const getRefreshCookieOptions = (rememberMe = false) => {
  const isProd = process.env.NODE_ENV === "production";
  const base = {
    httpOnly: true,
    secure: isProd,
    sameSite: isProd ? "strict" : "lax",
    path: "/api/auth",
  };
  if (rememberMe) {
    const expiresIn = process.env.REMEMBER_ME_EXPIRES_IN || "30d";
    base.maxAge = parseExpiryMs(expiresIn, 30 * 24 * 60 * 60 * 1000);
  }
  return base;
};

export const constantTimeEquals = (a, b) => {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const hashA = crypto.createHash("sha256").update(a).digest();
  const hashB = crypto.createHash("sha256").update(b).digest();
  return crypto.timingSafeEqual(hashA, hashB);
};