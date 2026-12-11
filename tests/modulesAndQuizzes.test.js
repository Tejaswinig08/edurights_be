import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import User from "../src/models/User.js";
import Module from "../src/models/Module.js";
import Quiz from "../src/models/Quiz.js";
import { generateAccessToken } from "../src/utils/tokens.js";
import {
  connectIsolatedTestDb,
  clearTestCollections,
  closeIsolatedTestDb,
  startIsolatedServer,
} from "./setupTestDb.js";

describe("Modules, Access Control, Quiz Secrecy & Scoring (Isolated Test DB)", () => {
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

  it("retrieves modules, restricts Level 2 modules from Level 1 students, and handles invalid slugs", async () => {
    const sL1 = await User.create({
      name: "L1",
      email: "l1@test.local",
      password: "hashedpassword123",
      role: "student",
      level: 1,
      points: 0,
      isVerified: true,
    });
    const sL2 = await User.create({
      name: "L2",
      email: "l2@test.local",
      password: "hashedpassword123",
      role: "student",
      level: 2,
      points: 110,
      isVerified: true,
    });

    await Module.create({
      title: "Safety Basics",
      slug: "safety-basics",
      description: "Level 1 module",
      order: 1,
      requiredLevel: 1,
      pointsReward: 100,
    });
    await Module.create({
      title: "Voice & Expression",
      slug: "voice-expression",
      description: "Level 2 module",
      order: 2,
      requiredLevel: 2,
      pointsReward: 100,
    });

    const t1 = generateAccessToken(sL1);
    const t2 = generateAccessToken(sL2);

    // List modules
    const listRes = await fetch(`${srv.baseUrl}/modules`, {
      headers: { Authorization: `Bearer ${t1}` },
    });
    assert.equal(listRes.status, 200);
    const listData = await listRes.json();
    assert.equal(listData.modules.length, 2);

    // Allowed level 1 access
    const l1Ok = await fetch(`${srv.baseUrl}/modules/safety-basics`, {
      headers: { Authorization: `Bearer ${t1}` },
    });
    assert.equal(l1Ok.status, 200);

    // Restricted level 2 access for L1 student
    const l1Blocked = await fetch(`${srv.baseUrl}/modules/voice-expression`, {
      headers: { Authorization: `Bearer ${t1}` },
    });
    assert.equal(l1Blocked.status, 403);
    const blockedData = await l1Blocked.json();
    assert.equal(blockedData.code, "MODULE_LOCKED");

    // Level 2 student allowed
    const l2Ok = await fetch(`${srv.baseUrl}/modules/voice-expression`, {
      headers: { Authorization: `Bearer ${t2}` },
    });
    assert.equal(l2Ok.status, 200);

    // Invalid module returns 404
    const missingRes = await fetch(`${srv.baseUrl}/modules/does-not-exist`, {
      headers: { Authorization: `Bearer ${t1}` },
    });
    assert.equal(missingRes.status, 404);
  });

  it("hides correct answers on fetch/check, rejects invalid submissions, and computes XP & level", async () => {
    const student = await User.create({
      name: "Quiz Taker",
      email: "quiz@test.local",
      password: "hashedpassword123",
      role: "student",
      level: 1,
      points: 60,
      isVerified: true,
    });
    const mod = await Module.create({
      title: "Right to Learn",
      slug: "right-to-learn",
      order: 1,
      requiredLevel: 1,
      pointsReward: 50,
    });
    await Quiz.create({
      moduleId: mod._id,
      questions: [
        { question: "Q1?", options: ["Right", "Wrong"], correctIndex: 0, explanation: "E1" },
        { question: "Q2?", options: ["Wrong", "Right"], correctIndex: 1, explanation: "E2" },
      ],
    });

    const token = generateAccessToken(student);

    // Quiz fetch strips correctIndex & explanation
    const qRes = await fetch(`${srv.baseUrl}/modules/right-to-learn/quiz`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(qRes.status, 200);
    const qData = await qRes.json();
    assert.equal(qData.quiz.questions[0].correctIndex, undefined);
    assert.equal(qData.quiz.questions[0].explanation, undefined);

    // Quiz check for wrong option never reveals correctIndex
    const wrongCheck = await fetch(`${srv.baseUrl}/modules/right-to-learn/quiz/check`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ questionIndex: 0, selectedOption: 1 }),
    });
    assert.equal(wrongCheck.status, 200);
    const wrongCheckData = await wrongCheck.json();
    assert.equal(wrongCheckData.isCorrect, false);
    assert.equal(wrongCheckData.correctIndex, undefined);

    // Invalid answer array length rejected (400)
    const badLenRes = await fetch(`${srv.baseUrl}/modules/right-to-learn/quiz/submit`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ answers: [0] }),
    });
    assert.equal(badLenRes.status, 400);

    // Out-of-range answer index rejected (400)
    const badOptRes = await fetch(`${srv.baseUrl}/modules/right-to-learn/quiz/submit`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ answers: [0, 99] }),
    });
    assert.equal(badOptRes.status, 400);

    // Valid full score (100% -> +50 XP -> 60 + 50 = 110 XP -> Level 2!)
    const submitRes = await fetch(`${srv.baseUrl}/modules/right-to-learn/quiz/submit`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ answers: [0, 1] }),
    });
    assert.equal(submitRes.status, 200);
    const submitData = await submitRes.json();
    assert.equal(submitData.score, 100);
    assert.equal(submitData.pointsEarned, 50);
    assert.equal(submitData.totalPoints, 110);
    assert.equal(submitData.level, 2);
  });

  it("enforces unique module slugs on admin update and clamps admin pagination", async () => {
    const admin = await User.create({
      name: "Admin Tester",
      email: "admin-mod@test.local",
      password: "hashedpassword123",
      role: "admin",
      isVerified: true,
    });
    const modA = await Module.create({ title: "Mod A", slug: "mod-a", order: 1, requiredLevel: 1 });
    const modB = await Module.create({ title: "Mod B", slug: "mod-b", order: 2, requiredLevel: 1 });
    const adminToken = generateAccessToken(admin);

    const dupSlugRes = await fetch(`${srv.baseUrl}/admin/modules/${modB._id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ slug: modA.slug }),
    });
    assert.equal(dupSlugRes.status, 409);

    const emptySlugRes = await fetch(`${srv.baseUrl}/admin/modules/${modB._id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ slug: "   " }),
    });
    assert.equal(emptySlugRes.status, 400);

    const clampedUsersRes = await fetch(`${srv.baseUrl}/admin/users?page=0&limit=500`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(clampedUsersRes.status, 200);
    const clampedData = await clampedUsersRes.json();
    assert.equal(clampedData.page, 1);
    assert.equal(clampedData.total, 1);
  });
});
