import express from "express";
import rateLimit from "express-rate-limit";

import {
  signup,
  login,
  getMe,
  updateProfile,
  updatePreferredLanguage,
  refreshTokenSession,
  logout,
  verifyEmail,
  resendVerificationEmail,
  forgotPassword,
  validateResetToken,
  resetPassword,
} from "../controllers/authController.js";

import protect from "../middleware/authMiddleware.js";

const router = express.Router();

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: "Too many authentication attempts. Please try again later.",
  },
});

const emailActionLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: "Too many email requests. Please wait a few minutes before trying again.",
  },
});

// ==========================================
// PUBLIC ROUTES
// ==========================================

router.post("/signup", authLimiter, signup);

router.post("/login", authLimiter, login);

router.post("/refresh", authLimiter, refreshTokenSession);

router.get("/verify-email/:token", authLimiter, verifyEmail);

router.post("/resend-verification", emailActionLimiter, resendVerificationEmail);

router.post("/forgot-password", emailActionLimiter, forgotPassword);

router.get("/reset-password/:token", authLimiter, validateResetToken);

router.post("/reset-password/:token", authLimiter, resetPassword);


// ==========================================
// PROTECTED ROUTES
// ==========================================

router.get(
  "/me",
  protect,
  getMe
);

router.put(
  "/profile",
  protect,
  updateProfile
);

router.patch(
  "/profile",
  protect,
  updateProfile
);

router.put(
  "/language",
  protect,
  updatePreferredLanguage
);


// ==========================================
// LOGOUT
// ==========================================

router.post("/logout", logout);

export default router;