import express from "express";
import {
  getModules,
  getModuleBySlug,
  saveEpisodeCheckpoint,
  clearEpisodeCheckpoint,
} from "../controllers/moduleController.js";
import { getQuiz, checkQuizAnswer, submitQuiz } from "../controllers/quizController.js";
import { getSummary } from "../controllers/progressController.js";
import protect from "../middleware/authMiddleware.js";
import requireModuleAccess from "../middleware/requireModuleAccess.js";

const router = express.Router();

router.use(protect);

router.get("/progress/summary", getSummary);
router.get("/", getModules);
router.get("/:slug", requireModuleAccess, getModuleBySlug);
router.put("/:slug/checkpoint", requireModuleAccess, saveEpisodeCheckpoint);
router.delete("/:slug/checkpoint", requireModuleAccess, clearEpisodeCheckpoint);
router.get("/:slug/quiz", requireModuleAccess, getQuiz);
router.post("/:slug/quiz/check", requireModuleAccess, checkQuizAnswer);
router.post("/:slug/quiz/submit", requireModuleAccess, submitQuiz);

export default router;
