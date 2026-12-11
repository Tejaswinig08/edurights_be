import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import User from "../src/models/User.js";
import Module from "../src/models/Module.js";
import Quiz from "../src/models/Quiz.js";
import Progress from "../src/models/Progress.js";
import KnowledgeArticle from "../src/models/KnowledgeArticle.js";
import { generateAccessToken } from "../src/utils/tokens.js";
import {
  connectIsolatedTestDb,
  clearTestCollections,
  closeIsolatedTestDb,
  startIsolatedServer,
} from "./setupTestDb.js";

describe("Progress Completion, Badges & Knowledge Hub (Isolated Test DB)", () => {
  let srv;

  before(async () => {
    await connectIsolatedTestDb();
    srv = await startIsolatedServer();
  });

  beforeEach(async () => {
    await clearTestCollections();
  });

  after(async () => {
    await srv.close();
    await closeIsolatedTestDb();
  });

  it("awards completion badge on >=70% pass, avoids duplicate badges on replay, and preserves snapshots", async () => {
    const student = await User.create({
      name: "Badge Seeker",
      email: "badges@test.local",
      password: "hashedpassword123",
      role: "student",
      level: 1,
      points: 0,
      isVerified: true,
    });
    const mod = await Module.create({
      title: "Digital Privacy",
      slug: "digital-privacy",
      order: 1,
      requiredLevel: 1,
      pointsReward: 60,
      badge: {
        enabled: true,
        name: "Privacy Champion",
        description: "Awarded for 70%+ in Digital Privacy",
        icon: "shield",
        tier: "gold",
      },
    });
    await Quiz.create({
      moduleId: mod._id,
      questions: [
        { question: "Q1?", options: ["A", "B"], correctIndex: 0 },
        { question: "Q2?", options: ["A", "B"], correctIndex: 1 },
      ],
    });

    const token = generateAccessToken(student);

    // 50% score -> no completion, no module badge
    const failRes = await (
      await fetch(`${srv.baseUrl}/modules/digital-privacy/quiz/submit`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ answers: [0, 0] }),
      })
    ).json();
    assert.equal(failRes.score, 50);
    assert.equal(failRes.newBadges.length, 0);

    const progressAfterFail = await Progress.findOne({ userId: student._id, moduleId: mod._id }).lean();
    assert.equal(progressAfterFail.completed, false);

    // 100% score -> completes module and awards Privacy Champion
    const passRes = await (
      await fetch(`${srv.baseUrl}/modules/digital-privacy/quiz/submit`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ answers: [0, 1] }),
      })
    ).json();
    assert.equal(passRes.score, 100);
    assert.equal(passRes.newBadges.length, 1);
    assert.equal(passRes.newBadges[0].name, "Privacy Champion");

    const progressAfterPass = await Progress.findOne({ userId: student._id, moduleId: mod._id }).lean();
    assert.equal(progressAfterPass.completed, true);

    // Replay 100% -> no duplicate badge
    const replayRes = await (
      await fetch(`${srv.baseUrl}/modules/digital-privacy/quiz/submit`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ answers: [0, 1] }),
      })
    ).json();
    assert.equal(replayRes.newBadges.length, 0);

    const dbUser = await User.findById(student._id).lean();
    assert.equal(dbUser.badges.filter((b) => b.moduleSlug === "digital-privacy").length, 1);
  });

  it("filters Knowledge Hub by article, faq, and case-study without duplicating records", async () => {
    const student = await User.create({
      name: "Reader",
      email: "reader@test.local",
      password: "hashedpassword123",
      role: "student",
      level: 1,
      points: 0,
      isVerified: true,
    });
    const token = generateAccessToken(student);

    await KnowledgeArticle.create([
      {
        title: "Real Story Hero",
        category: "article",
        secondaryCategories: ["case-study"],
        content: "UNICEF story of school access.",
        source: "UNICEF India",
      },
      {
        title: "Plain Guide Article",
        category: "article",
        secondaryCategories: [],
        content: "General reading material.",
        source: "EduRights",
      },
      {
        title: "What is RTE?",
        category: "faq",
        secondaryCategories: [],
        content: "Right to Education Act explained.",
        source: "EduRights",
      },
    ]);

    const articlesRes = await (
      await fetch(`${srv.baseUrl}/knowledge?category=article`, {
        headers: { Authorization: `Bearer ${token}` },
      })
    ).json();
    assert.equal(articlesRes.articles.length, 2);

    const caseStudiesRes = await (
      await fetch(`${srv.baseUrl}/knowledge?category=case-study`, {
        headers: { Authorization: `Bearer ${token}` },
      })
    ).json();
    assert.equal(caseStudiesRes.articles.length, 1);
    assert.equal(caseStudiesRes.articles[0].title, "Real Story Hero");

    const faqsRes = await (
      await fetch(`${srv.baseUrl}/knowledge?category=faq`, {
        headers: { Authorization: `Bearer ${token}` },
      })
    ).json();
    assert.equal(faqsRes.articles.length, 1);
    assert.equal(faqsRes.articles[0].title, "What is RTE?");

    const notFoundRes = await fetch(`${srv.baseUrl}/knowledge/000000000000000000000000`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(notFoundRes.status, 404);

    const badArticleIdRes = await fetch(`${srv.baseUrl}/knowledge/not-a-valid-object-id`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(badArticleIdRes.status, 400);

    const badFeedbackPost = await fetch(`${srv.baseUrl}/feedback`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ moduleId: "bad-id", rating: 5, comment: "Nice" }),
    });
    assert.equal(badFeedbackPost.status, 400);

    const badFeedbackGet = await fetch(`${srv.baseUrl}/feedback/my/bad-id`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(badFeedbackGet.status, 400);
  });
});
