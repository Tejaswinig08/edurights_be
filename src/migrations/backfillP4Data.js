/**
 * Idempotent Priority 4 Migration:
 * 1. Adds "case-study" to secondaryCategories on the existing Real Stories (category: "article")
 *    that summarize real-life child-rights stories with external references, without creating duplicates.
 * 2. Backfills default badge metadata (enabled, name, description, icon, tier, hi/mr/es translations)
 *    onto existing modules ONLY where module.badge.name is missing/empty.
 *
 * Safe to re-run; preserves all student users, progress, badges, FAQs, and custom modules.
 */
import dotenv from "dotenv";
import mongoose from "mongoose";
import KnowledgeArticle from "../models/KnowledgeArticle.js";
import Module from "../models/Module.js";

dotenv.config();

const DEFAULT_BADGES = {
  "my-safety-and-identity": {
    enabled: true,
    name: "Safety Guardian",
    description: "Conquered Safety Forest by scoring 70%+ on Protection & Identity.",
    icon: "shield",
    tier: "gold",
    translations: {
      hi: { name: "सुरक्षा संरक्षक", description: "सुरक्षा और पहचान में 70%+ अंक प्राप्त कर सेफ्टी फॉरेस्ट जीता।" },
      mr: { name: "सुरक्षा रक्षक", description: "सुरक्षा आणि ओळख मध्ये ७०%+ गुण मिळवून सेफ्टी फॉरेस्ट जिंकले." },
      es: { name: "Guardián de Seguridad", description: "Conquistaste el Bosque Seguro al obtener 70%+ en Protección e Identidad." },
    },
  },
  "my-life-and-wellbeing": {
    enabled: true,
    name: "Life Protector",
    description: "Mastered Survival, Health, Nutrition & Clean Water across Health & Care Island.",
    icon: "heart",
    tier: "gold",
    translations: {
      hi: { name: "जीवन रक्षक", description: "जीवन, स्वास्थ्य, पोषण और स्वच्छ पानी पर महारत हासिल की।" },
      mr: { name: "जीवन रक्षक", description: "जगणे, आरोग्य, पोषण आणि स्वच्छ पाण्यावर प्रभुत्व मिळवले." },
      es: { name: "Protector de la Vida", description: "Dominaste Supervivencia, Salud, Nutrición y Agua Limpia en la Isla del Cuidado." },
    },
  },
  "my-learning-and-growth": {
    enabled: true,
    name: "Knowledge Seeker",
    description: "Unlocked the Education Kingdom and mastered the Right to Education & Development.",
    icon: "book",
    tier: "gold",
    translations: {
      hi: { name: "ज्ञान खोजी", description: "शिक्षा और विकास के अधिकार में सफलता हासिल की।" },
      mr: { name: "ज्ञान शोधक", description: "शिक्षण आणि विकासाचा हक्क यशस्वीरीत्या पूर्ण केला." },
      es: { name: "Buscador del Saber", description: "Desbloqueaste el Reino de la Educación y dominaste el Derecho a la Educación." },
    },
  },
  "my-voice-and-freedom": {
    enabled: true,
    name: "Voice Champion",
    description: "Spoke up respectfully in Children's Voice City for Participation & Expression.",
    icon: "voice",
    tier: "gold",
    translations: {
      hi: { name: "आवाज़ चैंपियन", description: "चिल्ड्रन वॉयस सिटी में सहभागिता और अभिव्यक्ति का अधिकार निभाया।" },
      mr: { name: "आवाज चॅम्पियन", description: "सहभाग आणि अभिव्यक्ती स्वातंत्र्य हक्काचा सन्मान केला." },
      es: { name: "Campeón de la Voz", description: "Alzaste tu voz con respeto en Ciudad de las Voces por la Participación." },
    },
  },
  "my-family-equality-and-inclusion": {
    enabled: true,
    name: "Equality Hero",
    description: "Built the Bridge of Belonging in Equality Village for Family Care & Inclusion.",
    icon: "scale",
    tier: "gold",
    translations: {
      hi: { name: "समानता नायक", description: "समानता गांव में पारिवारिक देखभाल और समावेशन का पुल बनाया।" },
      mr: { name: "समानता नायक", description: "समानता गावात कुटुंब, समानता आणि समावेशनाचा पूल बांधला." },
      es: { name: "Héroe de la Igualdad", description: "Construiste el Puente de Inclusión en la Aldea de la Igualdad." },
    },
  },
  "my-play-and-privacy": {
    enabled: true,
    name: "Play & Privacy Star",
    description: "Protected digital secrets & defended the Right to Play in Play & Privacy Peaks.",
    icon: "play",
    tier: "gold",
    translations: {
      hi: { name: "खेल और निजता सितारा", description: "डिजिटल निजता की रक्षा की और खेलने के अधिकार का समर्थन किया।" },
      mr: { name: "खेळ आणि गोपनीयता तारा", description: "डिजिटल गोपनीयतेचे रक्षण केले आणि खेळण्याचा हक्क जपला." },
      es: { name: "Estrella de Juego y Privacidad", description: "Protegiste secretos digitales y defendiste el Derecho al Juego y Privacidad." },
    },
  },
  value: {
    enabled: true,
    name: "Mirror Truth Star",
    description: "Solved the Mirror Mystery and stood up for self-worth, consent & safe choices!",
    icon: "star",
    tier: "gold",
    translations: {
      hi: { name: "सत्य दर्पण सितारा", description: "द मिरर मिस्ट्री को सुलझाया और आत्म-सम्मान व सुरक्षित विकल्पों के अधिकार को जाना!" },
      mr: { name: "सत्य आरसा तारा", description: "द मिरर मिस्ट्री सोडवले आणि आत्म-सन्मान व सुरक्षित निवडींचे हक्क जपले!" },
      es: { name: "Estrella del Espejo", description: "¡Resolviste el Misterio del Espejo y defendiste tu autoestima y consentimiento!" },
    },
  },
};

export async function runP4Migration() {
  // 1. Tag Real Stories (existing UNICEF / seed articles that already contain educational real-story summaries & sourceUrl)
  const storyResult = await KnowledgeArticle.updateMany(
    {
      category: "article",
      sourceUrl: { $exists: true, $ne: "" },
      secondaryCategories: { $ne: "case-study" },
      $or: [
        { content: /What children can learn:/i },
        { source: /UNICEF/i },
      ],
    },
    {
      $addToSet: { secondaryCategories: "case-study" },
    }
  );

  // 2. Backfill default badge configurations only for modules lacking badge.name
  let modulesUpdated = 0;
  const modules = await Module.find();
  for (const mod of modules) {
    if (mod.badge?.name && mod.badge.name.trim()) continue;
    const preset = DEFAULT_BADGES[mod.slug];
    if (preset) {
      mod.badge = { ...preset, imageUrl: mod.badge?.imageUrl || "" };
      await mod.save();
      modulesUpdated++;
    }
  }

  return {
    realStoriesTagged: storyResult.modifiedCount || 0,
    modulesBackfilled: modulesUpdated,
  };
}

// Allow standalone CLI execution
if (import.meta.url === `file://${process.argv[1].replace(/\\/g, "/")}` || process.argv[1]?.endsWith("backfillP4Data.js")) {
  mongoose
    .connect(process.env.MONGO_URI)
    .then(async () => {
      const res = await runP4Migration();
      console.log("Priority 4 migration complete:", res);
      await mongoose.disconnect();
    })
    .catch((err) => {
      console.error("Priority 4 migration error:", err);
      process.exit(1);
    });
}
