import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import bcrypt from "bcryptjs";
import User from "../src/models/User.js";
import {
  connectIsolatedTestDb,
  clearTestCollections,
  closeIsolatedTestDb,
  startIsolatedServer,
} from "./setupTestDb.js";

describe("Authentication & Role-Based Access Control (Isolated Test DB)", () => {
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

  it("logs in a verified student, rejects invalid passwords, and blocks unverified accounts", async () => {
    const hash = await bcrypt.hash("StrongPass!1", 10);
    await User.create({
      name: "Verified Student",
      email: "verified@test.local",
      password: hash,
      role: "student",
      isVerified: true,
    });
    await User.create({
      name: "Unverified Student",
      email: "unverified@test.local",
      password: hash,
      role: "student",
      isVerified: false,
      emailVerificationTokenHash: "pending-verification-hash",
    });

    // Valid login
    const okRes = await fetch(`${srv.baseUrl}/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "verified@test.local", password: "StrongPass!1" }),
    });
    assert.equal(okRes.status, 200);
    const okData = await okRes.json();
    assert.equal(okData.success, true);
    assert.ok(okData.accessToken);
    assert.equal(okData.user.role, "student");

    // Wrong password
    const badRes = await fetch(`${srv.baseUrl}/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "verified@test.local", password: "WrongPassword!9" }),
    });
    assert.equal(badRes.status, 401);
    const badData = await badRes.json();
    assert.equal(badData.code, "INVALID_CREDENTIALS");

    // Unverified login blocked
    const unvRes = await fetch(`${srv.baseUrl}/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "unverified@test.local", password: "StrongPass!1" }),
    });
    assert.equal(unvRes.status, 403);
    const unvData = await unvRes.json();
    assert.equal(unvData.code, "EMAIL_NOT_VERIFIED");
  });

  it("enforces protected routes (401) and admin-only RBAC (403 for students, 200 for admins)", async () => {
    const hash = await bcrypt.hash("StrongPass!1", 10);
    await User.create({
      name: "Student User",
      email: "student@test.local",
      password: hash,
      role: "student",
      isVerified: true,
    });
    await User.create({
      name: "Admin User",
      email: "admin@test.local",
      password: hash,
      role: "admin",
      isVerified: true,
    });

    // Protected route without token
    const noAuthRes = await fetch(`${srv.baseUrl}/auth/me`);
    assert.equal(noAuthRes.status, 401);

    // Log in as student
    const sLogin = await (
      await fetch(`${srv.baseUrl}/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: "student@test.local", password: "StrongPass!1" }),
      })
    ).json();

    const sMeRes = await fetch(`${srv.baseUrl}/auth/me`, {
      headers: { Authorization: `Bearer ${sLogin.accessToken}` },
    });
    assert.equal(sMeRes.status, 200);

    const sAdminRes = await fetch(`${srv.baseUrl}/admin/dashboard`, {
      headers: { Authorization: `Bearer ${sLogin.accessToken}` },
    });
    assert.equal(sAdminRes.status, 403);

    // Log in as admin
    const aLogin = await (
      await fetch(`${srv.baseUrl}/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: "admin@test.local", password: "StrongPass!1" }),
      })
    ).json();

    const aAdminRes = await fetch(`${srv.baseUrl}/admin/dashboard`, {
      headers: { Authorization: `Bearer ${aLogin.accessToken}` },
    });
    assert.equal(aAdminRes.status, 200);
  });
});
