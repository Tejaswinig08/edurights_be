import User from "../models/User.js";
import Module from "../models/Module.js";
import Quiz from "../models/Quiz.js";
import Progress from "../models/Progress.js";
import KnowledgeArticle from "../models/KnowledgeArticle.js";
import Feedback from "../models/Feedback.js";
import mongoose from "mongoose";
import {
  translateModuleData,
  translateQuizData,
  translateBadgeData,
} from "../services/translationService.js";

const escapeRegex = (value = "") => String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const parsePagination = (query, defaultLimit = 20) => {
  const safePage = Math.max(1, parseInt(query?.page, 10) || 1);
  const safeLimit = Math.min(100, Math.max(1, parseInt(query?.limit, 10) || defaultLimit));
  return {
    page: safePage,
    limit: safeLimit,
    skip: (safePage - 1) * safeLimit,
  };
};

// ==========================================
// DASHBOARD STATS
// GET /api/admin/dashboard
// ==========================================
export const getDashboardStats = async (req, res) => {
  try {
    const [
      totalUsers,
      totalModules,
      totalQuizzes,
      totalFeedback,
      totalCompletions,
      totalKnowledge,
    ] = await Promise.all([
      User.countDocuments({ role: "student" }),
      Module.countDocuments(),
      Quiz.countDocuments(),
      Feedback.countDocuments(),
      Progress.countDocuments({ completed: true }),
      KnowledgeArticle.countDocuments(),
    ]);

    // Average quiz score
    const scoreAgg = await Progress.aggregate([
      { $match: { completed: true } },
      { $group: { _id: null, avgScore: { $avg: "$quizScore" } } },
    ]);
    const avgScore = scoreAgg.length > 0 ? Math.round(scoreAgg[0].avgScore) : 0;

    // Average feedback rating
    const ratingAgg = await Feedback.aggregate([
      { $group: { _id: null, avgRating: { $avg: "$rating" } } },
    ]);
    const avgRating = ratingAgg.length > 0 ? ratingAgg[0].avgRating.toFixed(1) : 0;

    // Recent registrations (last 5)
    const recentUsers = await User.find({ role: "student" })
      .sort({ createdAt: -1 })
      .limit(5)
      .select("name email createdAt level points")
      .lean();

    // Recent completions (last 5)
    const recentCompletions = await Progress.find({ completed: true })
      .sort({ completedAt: -1 })
      .limit(5)
      .populate("userId", "name email")
      .populate("moduleId", "title icon")
      .lean();

    // Recent feedback (last 5)
    const recentFeedback = await Feedback.find()
      .sort({ createdAt: -1 })
      .limit(5)
      .populate("user", "name")
      .populate("module", "title")
      .lean();

    return res.status(200).json({
      success: true,
      stats: {
        totalUsers,
        totalModules,
        totalQuizzes,
        totalFeedback,
        totalCompletions,
        totalKnowledge,
        avgScore,
        avgRating,
      },
      recentUsers,
      recentCompletions,
      recentFeedback,
    });
  } catch (error) {
    console.error("Error in getDashboardStats:", error);
    return res.status(500).json({ success: false, message: "Server error." });
  }
};

// ==========================================
// USERS
// ==========================================

// GET /api/admin/users
export const getAllUsers = async (req, res) => {
  try {
    const { search, role } = req.query;
    const { page, limit, skip } = parsePagination(req.query, 20);
    const filter = {};
    if (role) filter.role = role;
    if (search) {
      const safeSearch = escapeRegex(search);
      filter.$or = [
        { name: { $regex: safeSearch, $options: "i" } },
        { email: { $regex: safeSearch, $options: "i" } },
      ];
    }

    const [users, total] = await Promise.all([
      User.find(filter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .select("-password")
        .lean(),
      User.countDocuments(filter),
    ]);

    // Get completed module counts per user
    const userIds = users.map((u) => u._id);
    const completions = await Progress.aggregate([
      { $match: { userId: { $in: userIds }, completed: true } },
      { $group: { _id: "$userId", count: { $sum: 1 } } },
    ]);
    const completionMap = completions.reduce((acc, c) => {
      acc[c._id.toString()] = c.count;
      return acc;
    }, {});

    const usersWithData = users.map((u) => ({
      ...u,
      completedModules: completionMap[u._id.toString()] || 0,
    }));

    return res.status(200).json({
      success: true,
      users: usersWithData,
      total,
      page,
      pages: Math.ceil(total / limit),
    });
  } catch (error) {
    console.error("Error in getAllUsers:", error);
    return res.status(500).json({ success: false, message: "Server error." });
  }
};

// GET /api/admin/users/:id
export const getUserById = async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: "Invalid user ID." });
    }

    const user = await User.findById(id).select("-password").lean();
    if (!user) return res.status(404).json({ success: false, message: "User not found." });

    const progress = await Progress.find({ userId: id })
      .populate("moduleId", "title slug icon pointsReward")
      .lean();

    return res.status(200).json({ success: true, user, progress });
  } catch (error) {
    console.error("Error in getUserById:", error);
    return res.status(500).json({ success: false, message: "Server error." });
  }
};

// PATCH /api/admin/users/:id/role
export const updateUserRole = async (req, res) => {
  try {
    const { id } = req.params;
    const { role } = req.body;

    if (!["student", "admin"].includes(role)) {
      return res.status(400).json({ success: false, message: "Invalid role." });
    }
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: "Invalid user ID." });
    }

    // Prevent self-demotion
    if (id === req.user.userId) {
      return res.status(400).json({ success: false, message: "You cannot change your own role." });
    }

    const user = await User.findByIdAndUpdate(id, { role }, { new: true }).select("-password");
    if (!user) return res.status(404).json({ success: false, message: "User not found." });

    return res.status(200).json({ success: true, user });
  } catch (error) {
    console.error("Error in updateUserRole:", error);
    return res.status(500).json({ success: false, message: "Server error." });
  }
};

// ==========================================
// MODULES
// ==========================================

// Helper to extract clean YouTube video ID
const extractYouTubeId = (url) => {
  if (!url || typeof url !== "string") return null;
  const trimmed = url.trim();
  if (/^[a-zA-Z0-9_-]{11}$/.test(trimmed)) return trimmed;
  const patterns = [
    /(?:youtu\.be\/|youtube\.com\/(?:embed\/|v\/|watch\?v=|watch\?.+&v=|shorts\/|live\/))([a-zA-Z0-9_-]{11})/i,
    /^[a-zA-Z0-9_-]{11}$/,
  ];
  for (const pattern of patterns) {
    const match = trimmed.match(pattern);
    if (match && match[1]) return match[1];
  }
  return null;
};

// Validate and sanitize video list for storage
const validateAndCleanVideos = (videoList) => {
  if (!videoList || !Array.isArray(videoList)) return [];
  const cleaned = [];
  for (let i = 0; i < videoList.length; i++) {
    const v = videoList[i];
    if (!v) continue;
    const rawUrl = typeof v === "string" ? v : v.url;
    if (!rawUrl || !rawUrl.trim()) continue;
    const videoId = extractYouTubeId(rawUrl);
    if (!videoId) {
      throw new Error(`Video #${i + 1} has an invalid YouTube URL: "${rawUrl}". Supported formats: youtu.be, youtube.com/watch?v=..., or youtube.com/embed/...`);
    }
    cleaned.push({
      _id: v._id || undefined,
      title: (v.title && typeof v.title === "string" && v.title.trim()) || "Module Video",
      url: `https://www.youtube.com/watch?v=${videoId}`,
    });
  }
  return cleaned;
};

const VALID_BADGE_TIERS = new Set(["bronze", "silver", "gold", "purple", "royal"]);
const SAFE_IMAGE_DATA_URL_RE = /^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i;

const validateBadgeImageUrl = (rawUrl) => {
  if (!rawUrl || typeof rawUrl !== "string" || !rawUrl.trim()) return "";
  const trimmed = rawUrl.trim();
  if (trimmed.length > 500000) {
    throw new Error("Badge image is too large (max ~350KB encoded image).");
  }
  if (SAFE_IMAGE_DATA_URL_RE.test(trimmed)) return trimmed;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "https:" || parsed.protocol === "http:") {
      return trimmed;
    }
  } catch {
    // invalid URL
  }
  throw new Error("Badge image must be a valid PNG/JPEG/WebP/GIF upload or http(s) URL.");
};

const validateAndCleanBadge = async (rawBadge, existingBadge = null) => {
  if (!rawBadge || typeof rawBadge !== "object") return existingBadge || undefined;
  const enabled = rawBadge.enabled !== undefined ? Boolean(rawBadge.enabled) : existingBadge?.enabled ?? true;
  const name = rawBadge.name !== undefined ? String(rawBadge.name || "").trim() : existingBadge?.name || "";
  const description =
    rawBadge.description !== undefined ? String(rawBadge.description || "").trim() : existingBadge?.description || "";
  const icon = rawBadge.icon !== undefined ? String(rawBadge.icon || "award").trim() || "award" : existingBadge?.icon || "award";
  const tier = VALID_BADGE_TIERS.has(rawBadge.tier) ? rawBadge.tier : existingBadge?.tier || "gold";
  const imageUrl =
    rawBadge.imageUrl !== undefined
      ? validateBadgeImageUrl(rawBadge.imageUrl)
      : existingBadge?.imageUrl || "";

  if (enabled && !name) {
    throw new Error("Badge name is required when module completion badge is enabled.");
  }

  let translations = existingBadge?.translations || {};
  const manualTranslations =
    rawBadge.translations && typeof rawBadge.translations === "object" ? rawBadge.translations : {};

  if (name) {
    try {
      translations = await translateBadgeData({
        name,
        description,
        existingTranslations: manualTranslations,
      });
    } catch (err) {
      console.warn("Badge translation warning:", err.message);
      translations = manualTranslations;
    }
  }

  return {
    enabled,
    name: name.slice(0, 80),
    description: description.slice(0, 300),
    icon: icon.slice(0, 40),
    imageUrl,
    tier,
    translations,
  };
};

// GET /api/admin/modules
export const adminGetModules = async (req, res) => {
  try {
    const modules = await Module.find().sort({ order: 1 }).lean();
    return res.status(200).json({ success: true, modules });
  } catch (error) {
    console.error("Error in adminGetModules:", error);
    return res.status(500).json({ success: false, message: "Server error." });
  }
};

// POST /api/admin/modules
export const adminCreateModule = async (req, res) => {
  try {
    const { title, slug, description, icon, content, order, pointsReward, requiredLevel, videoUrls, badge } = req.body;

    if (!title || !slug) {
      return res.status(400).json({ success: false, message: "Title and slug are required." });
    }

    const existing = await Module.findOne({ slug: slug.trim().toLowerCase() });
    if (existing) {
      return res.status(409).json({ success: false, message: "A module with this slug already exists." });
    }

    let cleanedVideos = [];
    if (videoUrls) {
      try {
        cleanedVideos = validateAndCleanVideos(videoUrls);
      } catch (validationErr) {
        return res.status(400).json({ success: false, message: validationErr.message });
      }
    }

    let cleanedBadge;
    if (badge !== undefined) {
      try {
        cleanedBadge = await validateAndCleanBadge(badge);
      } catch (badgeErr) {
        return res.status(400).json({ success: false, message: badgeErr.message });
      }
    }

    let translations = {};
    try {
      translations = await translateModuleData({
        title: title.trim(),
        description: description?.trim() || "",
        content: content || "",
      });
    } catch (tErr) {
      console.warn("Translation failed during adminCreateModule:", tErr.message);
    }

    const module = await Module.create({
      title: title.trim(),
      slug: slug.trim().toLowerCase(),
      description: description?.trim(),
      icon,
      content,
      order: order || 0,
      pointsReward: pointsReward || 50,
      requiredLevel: requiredLevel || 1,
      videoUrls: cleanedVideos,
      ...(cleanedBadge ? { badge: cleanedBadge } : {}),
      translations,
    });

    return res.status(201).json({ success: true, module });
  } catch (error) {
    console.error("Error in adminCreateModule:", error);
    return res.status(500).json({ success: false, message: "Server error." });
  }
};

// PUT /api/admin/modules/:id
export const adminUpdateModule = async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: "Invalid module ID." });
    }

    const existingModule = await Module.findById(id);
    if (!existingModule) {
      return res.status(404).json({ success: false, message: "Module not found." });
    }

    const { title, slug, description, icon, content, order, pointsReward, requiredLevel, videoUrls, badge } = req.body;

    const updateData = {};
    if (title !== undefined) updateData.title = title.trim();
    if (slug !== undefined) {
      const cleanSlug = String(slug).trim().toLowerCase();
      if (!cleanSlug) {
        return res.status(400).json({ success: false, message: "Slug cannot be empty." });
      }
      const duplicateSlug = await Module.findOne({ slug: cleanSlug, _id: { $ne: id } });
      if (duplicateSlug) {
        return res.status(409).json({ success: false, message: "A module with this slug already exists." });
      }
      updateData.slug = cleanSlug;
    }
    if (description !== undefined) updateData.description = description?.trim();
    if (icon !== undefined) updateData.icon = icon;
    if (content !== undefined) updateData.content = content;
    if (order !== undefined) updateData.order = order;
    if (pointsReward !== undefined) updateData.pointsReward = pointsReward;
    if (requiredLevel !== undefined) updateData.requiredLevel = requiredLevel;

    // Only update videoUrls if explicitly passed; validate any provided URLs
    if (videoUrls !== undefined) {
      try {
        updateData.videoUrls = validateAndCleanVideos(videoUrls);
      } catch (validationErr) {
        return res.status(400).json({ success: false, message: validationErr.message });
      }
    }

    // Only update badge configuration when passed; preserve untouched fields safely
    if (badge !== undefined) {
      try {
        updateData.badge = await validateAndCleanBadge(badge, existingModule.badge);
      } catch (badgeErr) {
        return res.status(400).json({ success: false, message: badgeErr.message });
      }
    }

    // If title, description, or content changed, regenerate translations
    if (title !== undefined || description !== undefined || content !== undefined) {
      try {
        const freshTranslations = await translateModuleData({
          title: title !== undefined ? title.trim() : existingModule.title,
          description: description !== undefined ? description?.trim() : existingModule.description,
          content: content !== undefined ? content : existingModule.content,
        });
        updateData.translations = freshTranslations;
      } catch (tErr) {
        console.warn("Translation failed during adminUpdateModule:", tErr.message);
      }
    }

    const module = await Module.findByIdAndUpdate(
      id,
      updateData,
      { new: true, runValidators: true }
    );

    if (!module) return res.status(404).json({ success: false, message: "Module not found." });

    return res.status(200).json({ success: true, module });
  } catch (error) {
    console.error("Error in adminUpdateModule:", error);
    return res.status(500).json({ success: false, message: "Server error." });
  }
};

// DELETE /api/admin/modules/:id
export const adminDeleteModule = async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: "Invalid module ID." });
    }

    const module = await Module.findByIdAndDelete(id);
    if (!module) return res.status(404).json({ success: false, message: "Module not found." });

    // Also delete related quiz and progress
    await Quiz.deleteMany({ moduleId: id });
    await Progress.deleteMany({ moduleId: id });
    await Feedback.deleteMany({ module: id });

    return res.status(200).json({ success: true, message: "Module deleted successfully." });
  } catch (error) {
    console.error("Error in adminDeleteModule:", error);
    return res.status(500).json({ success: false, message: "Server error." });
  }
};

// ==========================================
// QUIZZES
// ==========================================

// GET /api/admin/quizzes
export const adminGetQuizzes = async (req, res) => {
  try {
    const quizzes = await Quiz.find().populate("moduleId", "title slug").lean();
    return res.status(200).json({ success: true, quizzes });
  } catch (error) {
    console.error("Error in adminGetQuizzes:", error);
    return res.status(500).json({ success: false, message: "Server error." });
  }
};

// POST /api/admin/quizzes
export const adminCreateQuiz = async (req, res) => {
  try {
    const { moduleId, questions } = req.body;

    if (!moduleId || !questions || !Array.isArray(questions) || questions.length === 0) {
      return res.status(400).json({ success: false, message: "Module ID and at least one question are required." });
    }

    if (!mongoose.Types.ObjectId.isValid(moduleId)) {
      return res.status(400).json({ success: false, message: "Invalid module ID." });
    }

    const module = await Module.findById(moduleId);
    if (!module) return res.status(404).json({ success: false, message: "Module not found." });

    const existing = await Quiz.findOne({ moduleId });
    if (existing) {
      return res.status(409).json({ success: false, message: "A quiz for this module already exists. Use PUT to update." });
    }

    const sanitizedQuestions = [];
    for (let i = 0; i < questions.length; i++) {
      const q = questions[i];
      if (!q || typeof q.question !== "string" || !q.question.trim()) {
        return res.status(400).json({ success: false, message: `Question #${i + 1} must have question text.` });
      }
      if (!Array.isArray(q.options) || q.options.length < 2) {
        return res.status(400).json({ success: false, message: `Question #${i + 1} must have at least 2 options.` });
      }
      const cleanOptions = q.options.map((opt) => String(opt || "").trim());
      if (cleanOptions.some((opt) => !opt)) {
        return res.status(400).json({ success: false, message: `Question #${i + 1} contains empty option text.` });
      }
      const cIndex = Number(q.correctIndex ?? 0);
      if (isNaN(cIndex) || cIndex < 0 || cIndex >= cleanOptions.length) {
        return res.status(400).json({ success: false, message: `Question #${i + 1} has an invalid correct answer selection.` });
      }
      sanitizedQuestions.push({
        question: q.question.trim(),
        options: cleanOptions,
        correctIndex: cIndex,
        explanation: (q.explanation && typeof q.explanation === "string" && q.explanation.trim()) || "",
      });
    }

    let translations = {};
    try {
      translations = await translateQuizData(sanitizedQuestions);
    } catch (tErr) {
      console.warn("Translation failed during adminCreateQuiz:", tErr.message);
    }

    const quiz = await Quiz.create({ moduleId, questions: sanitizedQuestions, translations });
    const populated = await Quiz.findById(quiz._id).populate("moduleId", "title slug");
    return res.status(201).json({ success: true, quiz: populated });
  } catch (error) {
    console.error("Error in adminCreateQuiz:", error);
    return res.status(500).json({ success: false, message: "Server error." });
  }
};

// PUT /api/admin/quizzes/:id
export const adminUpdateQuiz = async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: "Invalid quiz ID." });
    }

    const { questions } = req.body;
    if (!questions || !Array.isArray(questions) || questions.length === 0) {
      return res.status(400).json({ success: false, message: "At least one question is required." });
    }

    const sanitizedQuestions = [];
    for (let i = 0; i < questions.length; i++) {
      const q = questions[i];
      if (!q || typeof q.question !== "string" || !q.question.trim()) {
        return res.status(400).json({ success: false, message: `Question #${i + 1} must have question text.` });
      }
      if (!Array.isArray(q.options) || q.options.length < 2) {
        return res.status(400).json({ success: false, message: `Question #${i + 1} must have at least 2 options.` });
      }
      const cleanOptions = q.options.map((opt) => String(opt || "").trim());
      if (cleanOptions.some((opt) => !opt)) {
        return res.status(400).json({ success: false, message: `Question #${i + 1} contains empty option text.` });
      }
      const cIndex = Number(q.correctIndex ?? 0);
      if (isNaN(cIndex) || cIndex < 0 || cIndex >= cleanOptions.length) {
        return res.status(400).json({ success: false, message: `Question #${i + 1} has an invalid correct answer selection.` });
      }
      sanitizedQuestions.push({
        _id: q._id || undefined,
        question: q.question.trim(),
        options: cleanOptions,
        correctIndex: cIndex,
        explanation: (q.explanation && typeof q.explanation === "string" && q.explanation.trim()) || "",
      });
    }

    let translations = {};
    try {
      translations = await translateQuizData(sanitizedQuestions);
    } catch (tErr) {
      console.warn("Translation failed during adminUpdateQuiz:", tErr.message);
    }

    const quiz = await Quiz.findByIdAndUpdate(
      id,
      { questions: sanitizedQuestions, translations },
      { new: true, runValidators: true }
    ).populate("moduleId", "title slug");

    if (!quiz) return res.status(404).json({ success: false, message: "Quiz not found." });

    return res.status(200).json({ success: true, quiz });
  } catch (error) {
    console.error("Error in adminUpdateQuiz:", error);
    return res.status(500).json({ success: false, message: "Server error." });
  }
};

// DELETE /api/admin/quizzes/:id
export const adminDeleteQuiz = async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: "Invalid quiz ID." });
    }

    const quiz = await Quiz.findByIdAndDelete(id);
    if (!quiz) return res.status(404).json({ success: false, message: "Quiz not found." });

    return res.status(200).json({ success: true, message: "Quiz deleted successfully." });
  } catch (error) {
    console.error("Error in adminDeleteQuiz:", error);
    return res.status(500).json({ success: false, message: "Server error." });
  }
};

// ==========================================
// KNOWLEDGE ARTICLES
// ==========================================

const VALID_KNOWLEDGE_CATEGORIES = new Set(["article", "faq", "case-study"]);

const sanitizeSecondaryCategories = (secondaryCategories, primaryCategory) => {
  if (!Array.isArray(secondaryCategories)) return [];
  return [...new Set(secondaryCategories)]
    .map((c) => (typeof c === "string" ? c.trim() : ""))
    .filter((c) => VALID_KNOWLEDGE_CATEGORIES.has(c) && c !== primaryCategory);
};

// GET /api/admin/knowledge
export const adminGetKnowledge = async (req, res) => {
  try {
    const { category, search } = req.query;
    const andClauses = [];
    if (category) {
      if (category === "case-study") {
        andClauses.push({
          $or: [
            { category: "case-study" },
            { secondaryCategories: "case-study" },
            { tags: "case-study" },
          ],
        });
      } else {
        andClauses.push({ category });
      }
    }
    if (search) {
      const safeSearch = escapeRegex(search);
      andClauses.push({
        $or: [
          { title: { $regex: safeSearch, $options: "i" } },
          { content: { $regex: safeSearch, $options: "i" } },
        ],
      });
    }
    const filter = andClauses.length > 1 ? { $and: andClauses } : andClauses[0] || {};
    const articles = await KnowledgeArticle.find(filter).sort({ createdAt: -1 }).lean();
    return res.status(200).json({ success: true, articles });
  } catch (error) {
    console.error("Error in adminGetKnowledge:", error);
    return res.status(500).json({ success: false, message: "Server error." });
  }
};

// POST /api/admin/knowledge
export const adminCreateKnowledge = async (req, res) => {
  try {
    const { title, category, secondaryCategories, content, tags, sourceUrl, source, moduleSlug } = req.body;
    if (!title || !category || !content) {
      return res.status(400).json({ success: false, message: "Title, category, and content are required." });
    }
    if (!VALID_KNOWLEDGE_CATEGORIES.has(category)) {
      return res.status(400).json({ success: false, message: "Invalid knowledge article category." });
    }

    const article = await KnowledgeArticle.create({
      title: title.trim(),
      category,
      secondaryCategories: sanitizeSecondaryCategories(secondaryCategories, category),
      content: content.trim(),
      tags: Array.isArray(tags) ? tags : [],
      sourceUrl,
      source,
      moduleSlug,
    });

    return res.status(201).json({ success: true, article });
  } catch (error) {
    console.error("Error in adminCreateKnowledge:", error);
    return res.status(500).json({ success: false, message: "Server error." });
  }
};

// PUT /api/admin/knowledge/:id
export const adminUpdateKnowledge = async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: "Invalid article ID." });
    }

    const existing = await KnowledgeArticle.findById(id);
    if (!existing) return res.status(404).json({ success: false, message: "Article not found." });

    const { title, category, secondaryCategories, content, tags, sourceUrl, source, moduleSlug } = req.body;
    const nextPrimary = category !== undefined ? category : existing.category;
    if (!VALID_KNOWLEDGE_CATEGORIES.has(nextPrimary)) {
      return res.status(400).json({ success: false, message: "Invalid knowledge article category." });
    }

    const updateData = {};
    if (title !== undefined) updateData.title = title.trim();
    if (category !== undefined) updateData.category = category;
    if (secondaryCategories !== undefined) {
      updateData.secondaryCategories = sanitizeSecondaryCategories(secondaryCategories, nextPrimary);
    } else if (category !== undefined && Array.isArray(existing.secondaryCategories)) {
      updateData.secondaryCategories = existing.secondaryCategories.filter((c) => c !== category);
    }
    if (content !== undefined) updateData.content = content.trim();
    if (tags !== undefined) updateData.tags = Array.isArray(tags) ? tags : [];
    if (sourceUrl !== undefined) updateData.sourceUrl = sourceUrl;
    if (source !== undefined) updateData.source = source;
    if (moduleSlug !== undefined) updateData.moduleSlug = moduleSlug;

    const article = await KnowledgeArticle.findByIdAndUpdate(
      id,
      updateData,
      { new: true, runValidators: true }
    );

    return res.status(200).json({ success: true, article });
  } catch (error) {
    console.error("Error in adminUpdateKnowledge:", error);
    return res.status(500).json({ success: false, message: "Server error." });
  }
};

// DELETE /api/admin/knowledge/:id
export const adminDeleteKnowledge = async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: "Invalid article ID." });
    }

    const article = await KnowledgeArticle.findByIdAndDelete(id);
    if (!article) return res.status(404).json({ success: false, message: "Article not found." });

    return res.status(200).json({ success: true, message: "Article deleted." });
  } catch (error) {
    console.error("Error in adminDeleteKnowledge:", error);
    return res.status(500).json({ success: false, message: "Server error." });
  }
};

// ==========================================
// FEEDBACK MANAGEMENT
// ==========================================

// GET /api/admin/feedback
export const adminGetFeedback = async (req, res) => {
  try {
    const { status, moduleId, rating } = req.query;
    const { page, limit, skip } = parsePagination(req.query, 20);
    const filter = {};
    if (status) filter.status = status;
    if (moduleId && mongoose.Types.ObjectId.isValid(moduleId)) filter.module = moduleId;
    if (rating) filter.rating = Number(rating);

    const [feedbacks, total] = await Promise.all([
      Feedback.find(filter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .populate("user", "name email")
        .populate("module", "title slug icon")
        .lean(),
      Feedback.countDocuments(filter),
    ]);

    return res.status(200).json({
      success: true,
      feedbacks,
      total,
      page,
      pages: Math.ceil(total / limit),
    });
  } catch (error) {
    console.error("Error in adminGetFeedback:", error);
    return res.status(500).json({ success: false, message: "Server error." });
  }
};

// PATCH /api/admin/feedback/:id/status
export const adminUpdateFeedbackStatus = async (req, res) => {
  try {
    const { id } = req.params;
    const { status } = req.body;

    if (!["pending", "reviewed", "resolved"].includes(status)) {
      return res.status(400).json({ success: false, message: "Invalid status." });
    }
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: "Invalid feedback ID." });
    }

    const feedback = await Feedback.findByIdAndUpdate(id, { status }, { new: true });
    if (!feedback) return res.status(404).json({ success: false, message: "Feedback not found." });

    return res.status(200).json({ success: true, feedback });
  } catch (error) {
    console.error("Error in adminUpdateFeedbackStatus:", error);
    return res.status(500).json({ success: false, message: "Server error." });
  }
};

// DELETE /api/admin/feedback/:id
export const adminDeleteFeedback = async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: "Invalid feedback ID." });
    }

    const feedback = await Feedback.findByIdAndDelete(id);
    if (!feedback) return res.status(404).json({ success: false, message: "Feedback not found." });

    return res.status(200).json({ success: true, message: "Feedback deleted." });
  } catch (error) {
    console.error("Error in adminDeleteFeedback:", error);
    return res.status(500).json({ success: false, message: "Server error." });
  }
};

// ==========================================
// ANALYTICS
// GET /api/admin/analytics
// ==========================================
export const getAnalytics = async (req, res) => {
  try {
    // Users by level
    const usersByLevel = await User.aggregate([
      { $match: { role: "student" } },
      { $group: { _id: "$level", count: { $sum: 1 } } },
      { $sort: { _id: 1 } },
    ]);

    // Module completion counts
    const moduleCompletions = await Progress.aggregate([
      { $match: { completed: true } },
      { $group: { _id: "$moduleId", count: { $sum: 1 }, avgScore: { $avg: "$quizScore" } } },
      { $lookup: { from: "modules", localField: "_id", foreignField: "_id", as: "module" } },
      { $unwind: { path: "$module", preserveNullAndEmptyArrays: true } },
      { $project: { title: "$module.title", icon: "$module.icon", count: 1, avgScore: { $round: ["$avgScore", 1] } } },
      { $sort: { count: -1 } },
    ]);

    // Score distribution
    const scoreDistribution = await Progress.aggregate([
      { $match: { completed: true } },
      {
        $bucket: {
          groupBy: "$quizScore",
          boundaries: [0, 20, 40, 60, 80, 101],
          default: "Other",
          output: { count: { $sum: 1 } },
        },
      },
    ]);

    // Badge distribution
    const badgeDistribution = await User.aggregate([
      { $unwind: "$badges" },
      { $group: { _id: "$badges.name", count: { $sum: 1 } } },
      { $sort: { count: -1 } },
    ]);

    // Feedback stats by module
    const feedbackByModule = await Feedback.aggregate([
      { $group: { _id: "$module", count: { $sum: 1 }, avgRating: { $avg: "$rating" } } },
      { $lookup: { from: "modules", localField: "_id", foreignField: "_id", as: "module" } },
      { $unwind: { path: "$module", preserveNullAndEmptyArrays: true } },
      { $project: { title: "$module.title", count: 1, avgRating: { $round: ["$avgRating", 1] } } },
      { $sort: { count: -1 } },
    ]);

    // Recent registrations by day (last 30 days)
    const thirtyDaysAgo = new Date();
    thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
    const registrationsByDay = await User.aggregate([
      { $match: { role: "student", createdAt: { $gte: thirtyDaysAgo } } },
      {
        $group: {
          _id: { $dateToString: { format: "%Y-%m-%d", date: "$createdAt" } },
          count: { $sum: 1 },
        },
      },
      { $sort: { _id: 1 } },
    ]);

    return res.status(200).json({
      success: true,
      analytics: {
        usersByLevel,
        moduleCompletions,
        scoreDistribution,
        badgeDistribution,
        feedbackByModule,
        registrationsByDay,
      },
    });
  } catch (error) {
    console.error("Error in getAnalytics:", error);
    return res.status(500).json({ success: false, message: "Server error." });
  }
};
