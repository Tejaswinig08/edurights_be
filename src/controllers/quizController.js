import Quiz from "../models/Quiz.js";
import Module from "../models/Module.js";
import Progress from "../models/Progress.js";
import User from "../models/User.js";

const LEVEL_THRESHOLDS = [0, 100, 200, 325, 450];
const LEVEL_BADGES = [
  "Welcome Explorer",
  "Quick Learner",
  "Rights Champion",
  "Knowledge Hero",
  "Justice Master",
];

// Badge awarded when a module is completed (score >= 70%)
const MODULE_BADGES = {
  "my-safety-and-identity": { name: "Safety Guardian", icon: "shield" },
  "my-life-and-wellbeing": { name: "Life Protector", icon: "heart" },
  "my-learning-and-growth": { name: "Knowledge Seeker", icon: "book" },
  "my-voice-and-freedom": { name: "Voice Champion", icon: "voice" },
  "my-family-equality-and-inclusion": { name: "Equality Hero", icon: "scale" },
  "my-play-and-privacy": { name: "Play & Privacy Star", icon: "play" },
};

// ==========================================
// Get Quiz
// ==========================================
export const getQuiz = async (req, res) => {
  try {
    const { slug } = req.params;
    const module = req.targetModule || (await Module.findOne({ slug }).lean());
    if (!module) return res.status(404).json({ success: false, message: "Module not found" });

    const quiz = await Quiz.findOne({ moduleId: module._id }).lean();
    if (!quiz) return res.status(404).json({ success: false, message: "Quiz not found" });

    // Strip correctIndex and explanation
    const sanitizedQuestions = quiz.questions.map((q) => ({
      _id: q._id,
      question: q.question,
      options: q.options,
    }));

    let sanitizedTranslations = undefined;
    if (quiz.translations && typeof quiz.translations === "object") {
      sanitizedTranslations = {};
      for (const [lang, tList] of Object.entries(quiz.translations)) {
        if (Array.isArray(tList)) {
          sanitizedTranslations[lang] = tList.map((tq) => ({
            question: tq.question,
            options: tq.options,
          }));
        }
      }
    }

    return res.status(200).json({
      success: true,
      quiz: {
        _id: quiz._id,
        moduleId: quiz.moduleId,
        questions: sanitizedQuestions,
        translations: sanitizedTranslations,
      },
    });
  } catch (error) {
    console.error("Error in getQuiz:", error);
    return res.status(500).json({ success: false, message: "Server error" });
  }
};

// ==========================================
// Check Single Answer (Secure server-side validation — never reveals correctIndex)
// POST /api/modules/:slug/quiz/check
// ==========================================
export const checkQuizAnswer = async (req, res) => {
  try {
    const { slug } = req.params;
    const { questionIndex, selectedOption } = req.body || {};

    if (
      !Number.isInteger(questionIndex) ||
      questionIndex < 0 ||
      !Number.isInteger(selectedOption) ||
      selectedOption < 0
    ) {
      return res.status(400).json({
        success: false,
        message: "questionIndex and selectedOption must be valid non-negative integers",
      });
    }

    const module = req.targetModule || (await Module.findOne({ slug }).lean());
    if (!module) return res.status(404).json({ success: false, message: "Module not found" });

    const quiz = await Quiz.findOne({ moduleId: module._id }).lean();
    if (!quiz) return res.status(404).json({ success: false, message: "Quiz not found" });

    const question = quiz.questions[questionIndex];
    if (!question) {
      return res.status(404).json({ success: false, message: "Question not found" });
    }

    const optionsCount = Array.isArray(question.options) ? question.options.length : 0;
    if (selectedOption >= optionsCount) {
      return res.status(400).json({
        success: false,
        message: "selectedOption is out of bounds for this question",
      });
    }

    const isCorrect = selectedOption === question.correctIndex;

    // Never expose correctIndex; also suppress answer-revealing explanation when incorrect
    if (!isCorrect) {
      return res.status(200).json({
        success: true,
        isCorrect: false,
        explanation: "",
        translatedExplanations: {},
      });
    }

    const translatedExplanations = {};
    if (quiz.translations && typeof quiz.translations === "object") {
      for (const [lang, tList] of Object.entries(quiz.translations)) {
        if (Array.isArray(tList) && tList[questionIndex]?.explanation) {
          translatedExplanations[lang] = tList[questionIndex].explanation;
        }
      }
    }

    return res.status(200).json({
      success: true,
      isCorrect: true,
      explanation: question.explanation || "",
      translatedExplanations,
    });
  } catch (error) {
    console.error("Error in checkQuizAnswer:", error);
    return res.status(500).json({ success: false, message: "Server error" });
  }
};

// ==========================================
// Submit Quiz
// ==========================================
export const submitQuiz = async (req, res) => {
  try {
    const { slug } = req.params;
    const { answers } = req.body || {};

    if (!Array.isArray(answers)) {
      return res.status(400).json({
        success: false,
        message: "answers must be an array of selected option indexes",
      });
    }

    const module = req.targetModule || (await Module.findOne({ slug }).lean());
    if (!module) return res.status(404).json({ success: false, message: "Module not found" });

    const quiz = await Quiz.findOne({ moduleId: module._id });
    if (!quiz) return res.status(404).json({ success: false, message: "Quiz not found" });

    if (answers.length !== quiz.questions.length) {
      return res.status(400).json({
        success: false,
        message: `Expected ${quiz.questions.length} answers`,
      });
    }

    const invalidAnswer = answers.some(
      (a, idx) =>
        a !== null &&
        (!Number.isInteger(a) || a < -1 || a >= (quiz.questions[idx]?.options?.length || 0))
    );
    if (invalidAnswer) {
      return res.status(400).json({
        success: false,
        message: "Invalid answer option index provided",
      });
    }

    const user = await User.findById(req.user.userId);
    if (!user) {
      return res.status(401).json({ success: false, message: "Authenticated user not found" });
    }

    let correctCount = 0;
    const results = [];

    quiz.questions.forEach((q, idx) => {
      const userAnswer = answers[idx];
      const isCorrect = userAnswer === q.correctIndex;
      if (isCorrect) correctCount++;

      results.push({
        question: q.question,
        options: q.options,
        correctIndex: q.correctIndex,
        userAnswer,
        explanation: q.explanation,
      });
    });

    const score = Math.round((correctCount / quiz.questions.length) * 100);

    // Check progress
    let progress = await Progress.findOne({ userId: req.user.userId, moduleId: module._id });
    const oldScore = progress ? progress.quizScore : 0;

    let pointsEarned = 0;
    const newBadges = [];
    let userUpdated = false;

    if (score > oldScore) {
      const oldPoints = Math.round((oldScore / 100) * module.pointsReward);
      const newPoints = Math.round((score / 100) * module.pointsReward);
      pointsEarned = newPoints - oldPoints;
      
      user.points += pointsEarned;
      userUpdated = true;
      
      // Calculate new level
      let newLevel = 1;
      for (let i = LEVEL_THRESHOLDS.length - 1; i >= 0; i--) {
        if (user.points >= LEVEL_THRESHOLDS[i]) {
          newLevel = i + 1;
          break;
        }
      }
      
      // Award level-up badge
      if (newLevel > user.level) {
        user.level = newLevel;
        const badgeIndex = newLevel - 1;
        if (badgeIndex < LEVEL_BADGES.length) {
          const badgeName = LEVEL_BADGES[badgeIndex];
          const hasBadge = (user.badges || []).some(
            (b) => typeof b?.name === "string" && b.name.trim().toLowerCase() === badgeName.toLowerCase()
          );
          if (!hasBadge) {
            const levelBadge = { name: badgeName, icon: "award" };
            user.badges.push(levelBadge);
            newBadges.push(levelBadge);
          }
        }
      }
      
      // Update progress
      if (!progress) {
        progress = new Progress({
          userId: req.user.userId,
          moduleId: module._id,
        });
      }
      progress.quizScore = score;
      if (score >= 70) {
        progress.completed = true;
        progress.completedAt = new Date();
      }
      progress.episodeCheckpoint = null;
      await progress.save();
    } else if (progress && progress.episodeCheckpoint) {
      progress.episodeCheckpoint = null;
      await progress.save();
    }

    // Validate and award module completion badge (score >= 70%), even if retaking a maxed quiz
    if (score >= 70) {
      const configuredBadge = module.badge;
      const badgeEnabled = configuredBadge ? configuredBadge.enabled !== false : true;

      if (badgeEnabled) {
        const legacyFallback = MODULE_BADGES[slug];
        const badgeName = configuredBadge?.name?.trim() || legacyFallback?.name || "";

        if (badgeName) {
          const normName = badgeName.toLowerCase();
          const modIdStr = module._id.toString();

          const hasBadge = (user.badges || []).some((b) => {
            if (!b) return false;
            if (b.moduleId && b.moduleId.toString() === modIdStr) return true;
            if (b.moduleSlug && b.moduleSlug === slug) return true;
            return typeof b.name === "string" && b.name.trim().toLowerCase() === normName;
          });

          if (!hasBadge) {
            const awardedBadge = {
              name: badgeName,
              description: configuredBadge?.description?.trim() || "",
              icon: configuredBadge?.icon?.trim() || legacyFallback?.icon || "award",
              imageUrl: configuredBadge?.imageUrl || "",
              tier: configuredBadge?.tier || "gold",
              moduleSlug: slug,
              moduleId: module._id,
              translations: configuredBadge?.translations || {},
              earnedAt: new Date(),
            };
            user.badges.push(awardedBadge);
            newBadges.push(awardedBadge);
            userUpdated = true;
          }
        }
      }
    }

    if (userUpdated) {
      await user.save();
    }

    return res.status(200).json({
      success: true,
      score,
      pointsEarned,
      totalPoints: user.points,
      level: user.level,
      newBadge: newBadges.length > 0 ? newBadges[0] : null,
      newBadges,
      results,
    });

  } catch (error) {
    console.error("Error in submitQuiz:", error);
    return res.status(500).json({ success: false, message: "Server error" });
  }
};
