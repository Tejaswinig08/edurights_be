import Module from "../models/Module.js";
import User from "../models/User.js";

/**
 * Backend authorization middleware enforcing module requiredLevel.
 * Always loads trusted user role/level and module requiredLevel from MongoDB.
 */
const requireModuleAccess = async (req, res, next) => {
  try {
    if (!req.user?.userId) {
      return res.status(401).json({
        success: false,
        message: "Not authenticated.",
      });
    }

    const rawSlug = req.params?.slug;
    const slug = typeof rawSlug === "string" ? rawSlug.trim().toLowerCase() : "";
    if (!slug) {
      return res.status(400).json({
        success: false,
        message: "Invalid module identifier.",
      });
    }

    const [user, module] = await Promise.all([
      User.findById(req.user.userId).select("role level points badges").lean(),
      Module.findOne({ slug }).lean(),
    ]);

    if (!user) {
      return res.status(401).json({
        success: false,
        message: "Authenticated user not found.",
      });
    }

    if (!module) {
      return res.status(404).json({
        success: false,
        message: "Module not found",
      });
    }

    const requiredLevel = Number(module.requiredLevel) || 1;
    const userLevel = Number(user.level) || 1;

    if (user.role !== "admin" && userLevel < requiredLevel) {
      return res.status(403).json({
        success: false,
        code: "MODULE_LOCKED",
        requiredLevel,
        currentLevel: userLevel,
        message: `Level ${requiredLevel} is required to access this module.`,
      });
    }

    req.targetModule = module;
    req.currentUserRecord = user;
    next();
  } catch (error) {
    console.error("Error in requireModuleAccess:", error);
    return res.status(500).json({
      success: false,
      message: "Server error",
    });
  }
};

export default requireModuleAccess;
