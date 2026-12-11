import crypto from "node:crypto";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import User from "../models/User.js";

import {
  generateAccessToken,
  generateRefreshToken,
  hashToken,
  getRefreshCookieOptions,
  constantTimeEquals,
} from "../utils/tokens.js";
import {
  isEmailConfigured,
  sendVerificationEmail,
  sendPasswordResetEmail,
} from "../utils/emailService.js";

const EMAIL_VERIFY_TTL_MS = 15 * 60 * 1000; // 15 minutes
const PASSWORD_RESET_TTL_MS = 30 * 60 * 1000; // 30 minutes
const STRONG_PASSWORD_RE = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9]).{8,}$/;
const SUPPORTED_LANGUAGES = new Set(["en", "hi", "mr", "es"]);

const validatePasswordStrength = (password) => {
  if (typeof password !== "string" || password.length < 8) {
    return "Password must be at least 8 characters.";
  }
  if (!STRONG_PASSWORD_RE.test(password)) {
    return "Password must include uppercase, lowercase, number, and special character.";
  }
  return null;
};

const getClearRefreshCookieOptions = () => {
  const { maxAge: _maxAge, ...clearOpts } = getRefreshCookieOptions(true);
  return clearOpts;
};

const isAllowedCsrfOrigin = (req) => {
  const origin = req.get("origin");
  if (!origin) return true; // Same-origin non-browser or server-side call without Origin header
  const allowed = new Set(["http://localhost:5173", "http://127.0.0.1:5173"]);
  if (process.env.CLIENT_URL) {
    process.env.CLIENT_URL.split(",").forEach((u) => {
      const t = u.trim().replace(/\/+$/, "");
      if (t) allowed.add(t);
    });
  }
  return allowed.has(origin);
};

const getClientBaseUrl = (req) => {
  const configured = process.env.CLIENT_URL?.split(",")[0]?.trim();
  if (configured) return configured.replace(/\/+$/, "");
  const origin = req.get("origin");
  if (origin && isAllowedCsrfOrigin(req)) return origin.replace(/\/+$/, "");
  return "http://localhost:5173";
};

// ==========================================
// SIGNUP
// ==========================================

export const signup = async (req, res) => {
  try {
    const {
      name,
      email,
      password,
      role = "user",
      adminCode,
      language = "en",
    } = req.body;

    // 1. Required fields (strict string check to prevent NoSQL operator objects)
    if (
      typeof name !== "string" ||
      typeof email !== "string" ||
      typeof password !== "string" ||
      !name.trim() ||
      !email.trim() ||
      !password
    ) {
      return res.status(400).json({
        success: false,
        message:
          "Name, email and password are required.",
      });
    }

    // 1b. Role validation & Admin Security Check
    const normalizedRole = typeof role === "string" ? role.trim().toLowerCase() : "user";
    if (!["user", "student", "admin"].includes(normalizedRole)) {
      return res.status(400).json({
        success: false,
        message: "Invalid role selected. Allowed options are User and Admin.",
      });
    }

    let assignedRole = "student";
    if (normalizedRole === "admin") {
      const serverAdminCode = process.env.ADMIN_REGISTRATION_CODE;
      if (!serverAdminCode || !serverAdminCode.trim()) {
        console.error("ADMIN_REGISTRATION_CODE is not configured on server.");
        return res.status(500).json({
          success: false,
          message: "Admin registration is currently unavailable.",
        });
      }

      if (!adminCode || typeof adminCode !== "string" || !adminCode.trim()) {
        return res.status(403).json({
          success: false,
          code: "ADMIN_CODE_REQUIRED",
          message: "Admin authorization code is required for administrator registration.",
        });
      }

      if (!constantTimeEquals(adminCode.trim(), serverAdminCode.trim())) {
        return res.status(403).json({
          success: false,
          code: "INVALID_ADMIN_CODE",
          message: "Invalid admin authorization code. You are not authorized to create an Admin account.",
        });
      }

      assignedRole = "admin";
    }
    // 2. Clean input
    const cleanName = name.trim();

    const cleanEmail = email
      .trim()
      .toLowerCase();

    // 3. Validate name
    if (cleanName.length < 2) {
      return res.status(400).json({
        success: false,
        message:
          "Name must be at least 2 characters.",
      });
    }

    // 4. Validate email
    const emailRegex =
      /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

    if (!emailRegex.test(cleanEmail)) {
      return res.status(400).json({
        success: false,
        message:
          "Please enter a valid email address.",
      });
    }

    // 5. Validate password strength
    const passwordError = validatePasswordStrength(password);
    if (passwordError) {
      return res.status(400).json({
        success: false,
        message: passwordError,
      });
    }

    // 6. Check duplicate email
    const existingUser = await User.findOne({
      email: cleanEmail,
    });

    if (existingUser) {
      return res.status(409).json({
        success: false,
        code: "ACCOUNT_EXISTS",
        message:
          "An account with this email already exists.",
      });
    }

    // 7. Hash password & create hashed email verification token
    const hashedPassword = await bcrypt.hash(password, 12);
    const rawVerifyToken = crypto.randomBytes(32).toString("hex");
    const preferredLanguage = SUPPORTED_LANGUAGES.has(language) ? language : "en";

    // 8. Create user with assigned role
    const user = await User.create({
      name: cleanName,
      email: cleanEmail,
      password: hashedPassword,
      role: assignedRole,
      isVerified: false,
      preferredLanguage,
      emailVerificationTokenHash: hashToken(rawVerifyToken),
      emailVerificationExpires: new Date(Date.now() + EMAIL_VERIFY_TTL_MS),
    });

    const verifyUrl = `${getClientBaseUrl(req)}/verify-email/${rawVerifyToken}`;
    const emailResult = await sendVerificationEmail({
      to: cleanEmail,
      name: cleanName,
      verifyUrl,
      language: preferredLanguage,
    });

    const baseCreatedMsg =
      assignedRole === "admin"
        ? "Admin account created."
        : "Account created.";
    const verifySuffix = emailResult.sent
      ? " Please check your email to verify your account before logging in."
      : !emailResult.configured
      ? " Verification email was not sent because SMTP is not configured on the server (SMTP_HOST, SMTP_USER, SMTP_PASS required)."
      : " We could not send the verification email right now; please use Resend Verification from the login screen.";

    // 9. Response
    return res.status(201).json({
      success: true,
      requiresVerification: true,
      emailVerificationSent: emailResult.sent,
      emailConfigured: emailResult.configured,
      message: `${baseCreatedMsg}${verifySuffix}`,

      user: {
        id: user._id,
        name: user.name,
        email: user.email,
        role: user.role,
        isVerified: user.isVerified,
      },
    });

  } catch (error) {
    console.error(
      "Signup error:",
      error
    );

    return res.status(500).json({
      success: false,
      message:
        "Something went wrong while creating your account.",
    });
  }
};


// ==========================================
// LOGIN
// ==========================================

export const login = async (req, res) => {
  try {
    const {
      email,
      password,
      rememberMe = false,
    } = req.body;

    // 1. Required fields
    if (typeof email !== "string" || typeof password !== "string" || !email.trim() || !password) {
      return res.status(400).json({
        success: false,
        message:
          "Email and password are required.",
      });
    }

    // 2. Clean email
    const cleanEmail = email
      .trim()
      .toLowerCase();

    // 3. Find user (include password & refreshTokens for verification/session creation)
    const user = await User.findOne({
      email: cleanEmail,
    }).select("+password +refreshTokens");

    // 4. User not found
    if (!user) {
      return res.status(401).json({
        success: false,
        code: "INVALID_CREDENTIALS",
        message:
          "Invalid email or password.",
      });
    }

    // 5. Check password
    const passwordMatch =
      await bcrypt.compare(
        password,
        user.password
      );

    if (!passwordMatch) {
      return res.status(401).json({
        success: false,
        code: "INVALID_CREDENTIALS",
        message:
          "Invalid email or password.",
      });
    }

    // 5b. Require verified email before issuing any tokens/session (blocks false and missing isVerified consistently)
    if (user.isVerified !== true) {
      return res.status(403).json({
        success: false,
        code: "EMAIL_NOT_VERIFIED",
        message: "Please verify your email address before logging in.",
      });
    }

    // ======================================
    // 6. GENERATE ROTATING JWT TOKENS
    // ======================================

    const persistSession = rememberMe === true;
    const accessToken = generateAccessToken(user);
    const refreshSession = generateRefreshToken(user, undefined, persistSession);

    const now = new Date();
    const activeEntries = (Array.isArray(user.refreshTokens) ? user.refreshTokens : [])
      .filter((t) => t.expiresAt > now)
      .slice(-14);

    activeEntries.push({
      tokenHash: hashToken(refreshSession.token),
      familyId: refreshSession.familyId,
      revoked: false,
      replacedByHash: null,
      rememberMe: persistSession,
      expiresAt: refreshSession.expiresAt,
    });

    user.refreshTokens = activeEntries;
    await user.save();

    // ======================================
    // 7. STORE REFRESH TOKEN IN HTTPONLY COOKIE
    // ======================================

    res.cookie(
      "refreshToken",
      refreshSession.token,
      getRefreshCookieOptions(persistSession)
    );


    // ======================================
    // 8. LOGIN RESPONSE
    // ======================================

    return res.status(200).json({
      success: true,

      message:
        "Login successful.",

      accessToken,

      user: {
        id: user._id,
        name: user.name,
        email: user.email,
        role: user.role,
        isVerified: user.isVerified,
        points: user.points,
        level: user.level,
        badges: user.badges,
        preferredLanguage: user.preferredLanguage || "en",
      },
    });

  } catch (error) {
    console.error(
      "Login error:",
      error
    );

    return res.status(500).json({
      success: false,
      message:
        "Something went wrong while logging in.",
    });
  }
};

// ==========================================
// GET CURRENT USER
// ==========================================

export const getMe = async (req, res) => {
  try {
    const user = await User.findById(
      req.user.userId
    ).select("-password");

    if (!user) {
      return res.status(404).json({
        success: false,
        message: "User not found.",
      });
    }

    return res.status(200).json({
      success: true,
      user: {
        id: user._id,
        name: user.name,
        email: user.email,
        role: user.role,
        isVerified: user.isVerified,
        points: user.points,
        level: user.level,
        badges: user.badges,
        preferredLanguage: user.preferredLanguage || "en",
      },
    });

  } catch (error) {
    console.error(
      "Get current user error:",
      error
    );

    return res.status(500).json({
      success: false,
      message:
        "Unable to load user information.",
    });
  }
};

// ==========================================
// UPDATE PROFILE
// ==========================================

export const updateProfile = async (req, res) => {
  try {
    const { name, email } = req.body;
    const userId = req.user.userId;

    if (!name && !email) {
      return res.status(400).json({
        success: false,
        message: "Please provide a name or email to update.",
      });
    }

    const updates = {};

    // Validate and clean name if provided
    if (name !== undefined) {
      const cleanName = typeof name === "string" ? name.trim() : "";
      if (cleanName.length < 2) {
        return res.status(400).json({
          success: false,
          message: "Name must be at least 2 characters.",
        });
      }
      if (cleanName.length > 50) {
        return res.status(400).json({
          success: false,
          message: "Name cannot exceed 50 characters.",
        });
      }
      updates.name = cleanName;
    }

    // Validate and clean email if provided
    if (email !== undefined) {
      const cleanEmail = typeof email === "string" ? email.trim().toLowerCase() : "";
      const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
      if (!emailRegex.test(cleanEmail)) {
        return res.status(400).json({
          success: false,
          message: "Please enter a valid email address.",
        });
      }

      // Check duplicate email
      const existingUser = await User.findOne({
        email: cleanEmail,
        _id: { $ne: userId },
      });

      if (existingUser) {
        return res.status(409).json({
          success: false,
          code: "ACCOUNT_EXISTS",
          message: "An account with this email already exists.",
        });
      }

      updates.email = cleanEmail;
    }

    const updatedUser = await User.findByIdAndUpdate(
      userId,
      { $set: updates },
      { new: true, runValidators: true }
    ).select("-password");

    if (!updatedUser) {
      return res.status(404).json({
        success: false,
        message: "User not found.",
      });
    }

    return res.status(200).json({
      success: true,
      message: "Profile updated successfully.",
      user: {
        id: updatedUser._id,
        name: updatedUser.name,
        email: updatedUser.email,
        role: updatedUser.role,
        isVerified: updatedUser.isVerified,
        points: updatedUser.points,
        level: updatedUser.level,
        badges: updatedUser.badges,
        preferredLanguage: updatedUser.preferredLanguage || "en",
      },
    });
  } catch (error) {
    console.error("Update profile error:", error);
    return res.status(500).json({
      success: false,
      message: "Something went wrong while updating your profile.",
    });
  }
};

// ==========================================
// UPDATE PREFERRED LANGUAGE
// ==========================================

export const updatePreferredLanguage = async (req, res) => {
  try {
    const { language } = req.body;
    if (!["en", "hi", "mr", "es"].includes(language)) {
      return res.status(400).json({ success: false, message: "Invalid language selection." });
    }
    const user = await User.findByIdAndUpdate(
      req.user.userId,
      { preferredLanguage: language },
      { new: true }
    ).select("-password");

    return res.status(200).json({
      success: true,
      preferredLanguage: user?.preferredLanguage || "en",
    });
  } catch (error) {
    console.error("Error updating preferred language:", error);
    return res.status(500).json({ success: false, message: "Server error." });
  }
};

// ==========================================
// REFRESH ACCESS TOKEN (ROTATION + REUSE DETECTION)
// POST /api/auth/refresh
// ==========================================

export const refreshTokenSession = async (req, res) => {
  try {
    if (!isAllowedCsrfOrigin(req) || req.get("x-requested-with") !== "XMLHttpRequest") {
      return res.status(403).json({
        success: false,
        message: "Forbidden request origin or missing security header.",
      });
    }

    const rawRefreshToken = req.cookies?.refreshToken;
    if (!rawRefreshToken || typeof rawRefreshToken !== "string") {
      res.clearCookie("refreshToken", getClearRefreshCookieOptions());
      return res.status(401).json({
        success: false,
        code: "SESSION_EXPIRED",
        message: "Session expired. Please log in again.",
      });
    }

    let decoded;
    try {
      decoded = jwt.verify(rawRefreshToken, process.env.JWT_REFRESH_SECRET);
    } catch {
      res.clearCookie("refreshToken", getClearRefreshCookieOptions());
      return res.status(401).json({
        success: false,
        code: "SESSION_EXPIRED",
        message: "Session expired or invalid. Please log in again.",
      });
    }

    const user = await User.findById(decoded.userId).select("+refreshTokens");
    if (!user) {
      res.clearCookie("refreshToken", getClearRefreshCookieOptions());
      return res.status(401).json({
        success: false,
        code: "SESSION_EXPIRED",
        message: "Session invalid. Please log in again.",
      });
    }

    if (user.isVerified !== true) {
      res.clearCookie("refreshToken", getClearRefreshCookieOptions());
      return res.status(403).json({
        success: false,
        code: "EMAIL_NOT_VERIFIED",
        message: "Please verify your email address before logging in.",
      });
    }

    const incomingHash = hashToken(rawRefreshToken);
    const storedTokens = Array.isArray(user.refreshTokens) ? user.refreshTokens : [];
    const matched = storedTokens.find((t) => t.tokenHash === incomingHash);

    // Reuse detection: valid JWT signature not present OR already revoked/rotated
    if (!matched || matched.revoked || matched.replacedByHash) {
      const targetFamily = matched?.familyId || decoded.familyId;
      if (targetFamily) {
        user.refreshTokens = storedTokens.map((t) =>
          t.familyId === targetFamily ? { ...t.toObject?.() || t, revoked: true } : t
        );
        await user.save();
      }
      res.clearCookie("refreshToken", getClearRefreshCookieOptions());
      return res.status(401).json({
        success: false,
        code: "TOKEN_REUSED",
        message: "Session invalidated for security. Please log in again.",
      });
    }

    const now = new Date();
    if (matched.expiresAt <= now) {
      user.refreshTokens = storedTokens.filter((t) => t.expiresAt > now);
      await user.save();
      res.clearCookie("refreshToken", getClearRefreshCookieOptions());
      return res.status(401).json({
        success: false,
        code: "SESSION_EXPIRED",
        message: "Session expired. Please log in again.",
      });
    }

    // Rotate refresh token cleanly within the same session family
    const persistSession = Boolean(matched.rememberMe);
    const accessToken = generateAccessToken(user);
    const nextRefresh = generateRefreshToken(user, matched.familyId, persistSession);
    const nextHash = hashToken(nextRefresh.token);

    matched.revoked = true;
    matched.replacedByHash = nextHash;

    // Prune expired tokens and cap old revoked tokens while keeping recent rotated records for reuse detection
    const filtered = storedTokens.filter((t) => t.expiresAt > now);
    const activeAndRecent = filtered.slice(-14);
    activeAndRecent.push({
      tokenHash: nextHash,
      familyId: matched.familyId,
      revoked: false,
      replacedByHash: null,
      rememberMe: persistSession,
      expiresAt: nextRefresh.expiresAt,
    });

    user.refreshTokens = activeAndRecent;
    await user.save();

    res.cookie("refreshToken", nextRefresh.token, getRefreshCookieOptions(persistSession));

    return res.status(200).json({
      success: true,
      accessToken,
      rememberMe: persistSession,
    });
  } catch (error) {
    console.error("Error refreshing session:", error);
    return res.status(500).json({
      success: false,
      message: "Unable to refresh session.",
    });
  }
};

// ==========================================
// LOGOUT (REVOKE REFRESH SESSION)
// POST /api/auth/logout
// ==========================================

export const logout = async (req, res) => {
  try {
    if (!isAllowedCsrfOrigin(req)) {
      return res.status(403).json({
        success: false,
        message: "Forbidden request origin.",
      });
    }

    const rawRefreshToken = req.cookies?.refreshToken;
    if (rawRefreshToken && typeof rawRefreshToken === "string") {
      try {
        const decoded = jwt.verify(rawRefreshToken, process.env.JWT_REFRESH_SECRET, {
          ignoreExpiration: true,
        });
        if (decoded?.userId) {
          const user = await User.findById(decoded.userId).select("+refreshTokens");
          if (user && Array.isArray(user.refreshTokens)) {
            const incomingHash = hashToken(rawRefreshToken);
            const matched = user.refreshTokens.find((t) => t.tokenHash === incomingHash);
            const targetFamily = matched?.familyId || decoded.familyId;
            user.refreshTokens = user.refreshTokens.map((t) => {
              const obj = t.toObject ? t.toObject() : t;
              if (obj.tokenHash === incomingHash || (targetFamily && obj.familyId === targetFamily)) {
                return { ...obj, revoked: true };
              }
              return obj;
            });
            await user.save();
          }
        }
      } catch {
        // Still clear cookie even if malformed
      }
    }

    res.clearCookie("refreshToken", getClearRefreshCookieOptions());

    return res.status(200).json({
      success: true,
      message: "Logged out successfully.",
    });
  } catch (error) {
    console.error("Logout error:", error);
    res.clearCookie("refreshToken", getClearRefreshCookieOptions());
    return res.status(200).json({
      success: true,
      message: "Logged out successfully.",
    });
  }
};

// ==========================================
// VERIFY EMAIL
// GET /api/auth/verify-email/:token
// ==========================================

export const verifyEmail = async (req, res) => {
  try {
    const rawToken = typeof req.params?.token === "string" ? req.params.token.trim() : "";
    if (!/^[a-f0-9]{64}$/i.test(rawToken)) {
      return res.status(400).json({
        success: false,
        code: "INVALID_OR_EXPIRED_TOKEN",
        message: "Verification link is invalid or has expired.",
      });
    }

    const tokenHash = hashToken(rawToken);
    const user = await User.findOne({
      emailVerificationTokenHash: tokenHash,
      emailVerificationExpires: { $gt: new Date() },
    }).select("+emailVerificationTokenHash +emailVerificationExpires");

    if (!user) {
      return res.status(400).json({
        success: false,
        code: "INVALID_OR_EXPIRED_TOKEN",
        message: "Verification link is invalid or has expired.",
      });
    }

    user.isVerified = true;
    user.emailVerificationTokenHash = null;
    user.emailVerificationExpires = null;
    await user.save();

    return res.status(200).json({
      success: true,
      message: "Email verified successfully. You can now log in.",
    });
  } catch (error) {
    console.error("Verify email error:", error);
    return res.status(500).json({
      success: false,
      message: "Unable to verify email right now.",
    });
  }
};

// ==========================================
// RESEND VERIFICATION EMAIL (NON-ENUMERATING)
// POST /api/auth/resend-verification
// ==========================================

export const resendVerificationEmail = async (req, res) => {
  try {
    const { email, language = "en" } = req.body;
    if (typeof email !== "string" || !email.trim()) {
      return res.status(400).json({
        success: false,
        message: "Email address is required.",
      });
    }

    const cleanEmail = email.trim().toLowerCase();
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(cleanEmail)) {
      return res.status(400).json({
        success: false,
        message: "Please enter a valid email address.",
      });
    }

    if (!isEmailConfigured()) {
      return res.status(503).json({
        success: false,
        code: "EMAIL_NOT_CONFIGURED",
        emailConfigured: false,
        message: "Verification emails cannot be sent because the server email service is not configured (SMTP_HOST, SMTP_USER, SMTP_PASS required).",
      });
    }

    const user = await User.findOne({ email: cleanEmail }).select(
      "+emailVerificationTokenHash +emailVerificationExpires"
    );

    if (user && user.isVerified !== true) {
      const rawVerifyToken = crypto.randomBytes(32).toString("hex");
      user.emailVerificationTokenHash = hashToken(rawVerifyToken);
      user.emailVerificationExpires = new Date(Date.now() + EMAIL_VERIFY_TTL_MS);
      await user.save();

      const preferredLanguage = SUPPORTED_LANGUAGES.has(user.preferredLanguage)
        ? user.preferredLanguage
        : SUPPORTED_LANGUAGES.has(language)
        ? language
        : "en";
      const verifyUrl = `${getClientBaseUrl(req)}/verify-email/${rawVerifyToken}`;
      const result = await sendVerificationEmail({
        to: user.email,
        name: user.name,
        verifyUrl,
        language: preferredLanguage,
      });

      if (!result.sent) {
        return res.status(503).json({
          success: false,
          code: "EMAIL_SEND_FAILED",
          emailConfigured: true,
          message: "Unable to send verification email right now. Please try again later.",
        });
      }
    }

    return res.status(200).json({
      success: true,
      emailConfigured: true,
      message: "If an unverified account exists for this email, a verification link has been sent.",
    });
  } catch (error) {
    console.error("Resend verification error:", error);
    return res.status(500).json({
      success: false,
      message: "Unable to process verification request right now.",
    });
  }
};

// ==========================================
// FORGOT PASSWORD (NON-ENUMERATING)
// POST /api/auth/forgot-password
// ==========================================

export const forgotPassword = async (req, res) => {
  try {
    const { email, language = "en" } = req.body;
    if (typeof email !== "string" || !email.trim()) {
      return res.status(400).json({
        success: false,
        message: "Email address is required.",
      });
    }

    const cleanEmail = email.trim().toLowerCase();
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(cleanEmail)) {
      return res.status(400).json({
        success: false,
        message: "Please enter a valid email address.",
      });
    }

    if (!isEmailConfigured()) {
      return res.status(503).json({
        success: false,
        code: "EMAIL_NOT_CONFIGURED",
        emailConfigured: false,
        message: "Password reset emails cannot be sent because the server email service is not configured.",
      });
    }

    const user = await User.findOne({ email: cleanEmail }).select(
      "+passwordResetTokenHash +passwordResetExpires"
    );

    if (user) {
      const rawResetToken = crypto.randomBytes(32).toString("hex");
      user.passwordResetTokenHash = hashToken(rawResetToken);
      user.passwordResetExpires = new Date(Date.now() + PASSWORD_RESET_TTL_MS);
      await user.save();

      const preferredLanguage = SUPPORTED_LANGUAGES.has(user.preferredLanguage)
        ? user.preferredLanguage
        : SUPPORTED_LANGUAGES.has(language)
        ? language
        : "en";
      const resetUrl = `${getClientBaseUrl(req)}/reset-password/${rawResetToken}`;
      const result = await sendPasswordResetEmail({
        to: user.email,
        name: user.name,
        resetUrl,
        language: preferredLanguage,
      });

      if (!result.sent) {
        return res.status(503).json({
          success: false,
          code: "EMAIL_SEND_FAILED",
          emailConfigured: true,
          message: "Unable to send password reset email right now. Please try again later.",
        });
      }
    }

    return res.status(200).json({
      success: true,
      emailConfigured: true,
      message: "If an account exists for this email, a password reset link has been sent.",
    });
  } catch (error) {
    console.error("Forgot password error:", error);
    return res.status(500).json({
      success: false,
      message: "Unable to process password reset request right now.",
    });
  }
};

// ==========================================
// VALIDATE RESET TOKEN
// GET /api/auth/reset-password/:token
// ==========================================

export const validateResetToken = async (req, res) => {
  try {
    const rawToken = typeof req.params?.token === "string" ? req.params.token.trim() : "";
    if (!/^[a-f0-9]{64}$/i.test(rawToken)) {
      return res.status(400).json({
        success: false,
        valid: false,
        code: "INVALID_OR_EXPIRED_TOKEN",
        message: "Password reset link is invalid or has expired.",
      });
    }

    const tokenHash = hashToken(rawToken);
    const user = await User.findOne({
      passwordResetTokenHash: tokenHash,
      passwordResetExpires: { $gt: new Date() },
    }).select("_id");

    if (!user) {
      return res.status(400).json({
        success: false,
        valid: false,
        code: "INVALID_OR_EXPIRED_TOKEN",
        message: "Password reset link is invalid or has expired.",
      });
    }

    return res.status(200).json({
      success: true,
      valid: true,
      message: "Reset link is valid.",
    });
  } catch (error) {
    console.error("Validate reset token error:", error);
    return res.status(500).json({
      success: false,
      valid: false,
      message: "Unable to validate reset link right now.",
    });
  }
};

// ==========================================
// RESET PASSWORD
// POST /api/auth/reset-password/:token
// ==========================================

export const resetPassword = async (req, res) => {
  try {
    const rawToken = typeof req.params?.token === "string" ? req.params.token.trim() : "";
    const { password } = req.body;

    if (!/^[a-f0-9]{64}$/i.test(rawToken)) {
      return res.status(400).json({
        success: false,
        code: "INVALID_OR_EXPIRED_TOKEN",
        message: "Password reset link is invalid or has expired.",
      });
    }

    const passwordError = validatePasswordStrength(password);
    if (passwordError) {
      return res.status(400).json({
        success: false,
        message: passwordError,
      });
    }

    const tokenHash = hashToken(rawToken);
    const user = await User.findOne({
      passwordResetTokenHash: tokenHash,
      passwordResetExpires: { $gt: new Date() },
    }).select("+password +passwordResetTokenHash +passwordResetExpires +refreshTokens");

    if (!user) {
      return res.status(400).json({
        success: false,
        code: "INVALID_OR_EXPIRED_TOKEN",
        message: "Password reset link is invalid or has expired.",
      });
    }

    user.password = await bcrypt.hash(password, 12);
    user.passwordResetTokenHash = null;
    user.passwordResetExpires = null;
    // Revoke all existing refresh sessions so compromised sessions cannot continue
    user.refreshTokens = [];
    await user.save();

    res.clearCookie("refreshToken", getClearRefreshCookieOptions());

    return res.status(200).json({
      success: true,
      message: "Your password has been reset successfully. You can now log in.",
    });
  } catch (error) {
    console.error("Reset password error:", error);
    return res.status(500).json({
      success: false,
      message: "Unable to reset password right now.",
    });
  }
};