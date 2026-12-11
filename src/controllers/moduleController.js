import Module from "../models/Module.js";
import Progress from "../models/Progress.js";
import User from "../models/User.js";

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

// Sanitize video data for regular users: expose videoId for player, hide raw URL
const sanitizeVideos = (videoUrls) => {
  if (!Array.isArray(videoUrls)) return [];
  return videoUrls
    .map((v) => {
      const vid = extractYouTubeId(v?.url || v?.videoId);
      return {
        _id: v?._id,
        title: v?.title || "Module Video",
        videoId: vid,
      };
    })
    .filter((v) => Boolean(v.videoId));
};

const hasActiveCheckpoint = (cp) => {
  if (!cp || typeof cp !== "object") return false;
  return Boolean(
    cp.actIndex > 0 ||
      cp.stepIndex > 0 ||
      (Array.isArray(cp.foundHotspots) && cp.foundHotspots.length > 0) ||
      cp.miniGameDone ||
      (Array.isArray(cp.answers) && cp.answers.some((a) => typeof a === "number" && a >= 0))
  );
};

// ==========================================
// Get all modules
// ==========================================
export const getModules = async (req, res) => {
  try {
    const [modules, user, progresses] = await Promise.all([
      Module.find().sort({ order: 1 }).lean(),
      User.findById(req.user.userId).select("role level").lean(),
      Progress.find({ userId: req.user.userId }).lean(),
    ]);

    if (!user) {
      return res.status(401).json({ success: false, message: "Authenticated user not found." });
    }

    const userLevel = Number(user.level) || 1;
    const isAdmin = user.role === "admin";

    const progressMap = progresses.reduce((acc, prog) => {
      acc[prog.moduleId.toString()] = prog;
      return acc;
    }, {});

    const modulesWithProgress = modules.map((mod) => {
      const prog = progressMap[mod._id.toString()];
      const requiredLevel = Number(mod.requiredLevel) || 1;
      const unlocked = isAdmin || userLevel >= requiredLevel;
      return {
        ...mod,
        content: unlocked ? mod.content : "",
        translations: unlocked ? mod.translations : undefined,
        videoUrls: unlocked ? sanitizeVideos(mod.videoUrls) : [],
        isLocked: !unlocked,
        userProgress: prog
          ? {
              completed: Boolean(prog.completed),
              quizScore: prog.quizScore || 0,
              hasCheckpoint: hasActiveCheckpoint(prog.episodeCheckpoint),
            }
          : null,
      };
    });

    return res.status(200).json({ success: true, modules: modulesWithProgress });
  } catch (error) {
    console.error("Error in getModules:", error);
    return res.status(500).json({ success: false, message: "Server error" });
  }
};

// ==========================================
// Get module by slug
// ==========================================
export const getModuleBySlug = async (req, res) => {
  try {
    const { slug } = req.params;
    const module = req.targetModule || (await Module.findOne({ slug }).lean());

    if (!module) {
      return res.status(404).json({ success: false, message: "Module not found" });
    }

    const progress = await Progress.findOne({
      userId: req.user.userId,
      moduleId: module._id,
    }).lean();

    const sanitizedModule = {
      ...module,
      videoUrls: sanitizeVideos(module.videoUrls),
    };

    return res.status(200).json({
      success: true,
      module: sanitizedModule,
      progress: progress || null,
    });
  } catch (error) {
    console.error("Error in getModuleBySlug:", error);
    return res.status(500).json({ success: false, message: "Server error" });
  }
};

// ==========================================
// Save Episode Checkpoint (Resumable Story Session)
// PUT /api/modules/:slug/checkpoint
// ==========================================
export const saveEpisodeCheckpoint = async (req, res) => {
  try {
    const { slug } = req.params;
    const module = req.targetModule || (await Module.findOne({ slug }).lean());
    if (!module) {
      return res.status(404).json({ success: false, message: "Module not found" });
    }

    const body = req.body || {};
    const toSafeIndex = (v) => {
      const n = Number(v);
      return Number.isFinite(n) && n >= 0 ? Math.floor(n) : 0;
    };

    const sanitizedAnswers = Array.isArray(body.answers)
      ? body.answers
          .slice(0, 50)
          .map((v) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.floor(v) : -1))
      : [];

    const sanitizedCheckedMap = {};
    if (body.checkedMap && typeof body.checkedMap === "object" && !Array.isArray(body.checkedMap)) {
      for (const [k, val] of Object.entries(body.checkedMap)) {
        if (!/^\d+$/.test(k) || !val || typeof val !== "object") continue;
        const sel = typeof val.selectedOption === "number" && Number.isFinite(val.selectedOption) && val.selectedOption >= 0
          ? Math.floor(val.selectedOption)
          : 0;
        const isCorrect = Boolean(val.isCorrect);
        sanitizedCheckedMap[k] = {
          selectedOption: sel,
          isCorrect,
          explanation: isCorrect && typeof val.explanation === "string" ? val.explanation.slice(0, 600) : "",
        };
      }
    }

    const sanitizedHotspots = Array.isArray(body.foundHotspots)
      ? body.foundHotspots.filter((h) => typeof h === "string").slice(0, 20)
      : [];

    const checkpoint = {
      actIndex: toSafeIndex(body.actIndex),
      stepIndex: toSafeIndex(body.stepIndex),
      actId: typeof body.actId === "string" ? body.actId.slice(0, 64) : "",
      answers: sanitizedAnswers,
      checkedMap: sanitizedCheckedMap,
      foundHotspots: sanitizedHotspots,
      miniGameDone: Boolean(body.miniGameDone),
      updatedAt: new Date(),
    };

    const progress = await Progress.findOneAndUpdate(
      { userId: req.user.userId, moduleId: module._id },
      {
        $set: { episodeCheckpoint: checkpoint },
        $setOnInsert: { quizScore: 0, completed: false },
      },
      { upsert: true, new: true }
    ).lean();

    return res.status(200).json({
      success: true,
      episodeCheckpoint: progress?.episodeCheckpoint || checkpoint,
    });
  } catch (error) {
    console.error("Error in saveEpisodeCheckpoint:", error);
    return res.status(500).json({ success: false, message: "Server error" });
  }
};

// ==========================================
// Clear Episode Checkpoint (Intentional Restart)
// DELETE /api/modules/:slug/checkpoint
// ==========================================
export const clearEpisodeCheckpoint = async (req, res) => {
  try {
    const { slug } = req.params;
    const module = req.targetModule || (await Module.findOne({ slug }).lean());
    if (!module) {
      return res.status(404).json({ success: false, message: "Module not found" });
    }

    await Progress.updateOne(
      { userId: req.user.userId, moduleId: module._id },
      { $set: { episodeCheckpoint: null } }
    );

    return res.status(200).json({ success: true });
  } catch (error) {
    console.error("Error in clearEpisodeCheckpoint:", error);
    return res.status(500).json({ success: false, message: "Server error" });
  }
};
