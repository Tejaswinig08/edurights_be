import dotenv from "dotenv";
import mongoose from "mongoose";
import path from "node:path";
import { fileURLToPath } from "node:url";
import app from "../src/app.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, "../.env") });

const ISOLATED_DB_NAME = "edurights_automated_test";

export function buildIsolatedTestUri() {
  if (process.env.MONGO_TEST_URI) {
    return process.env.MONGO_TEST_URI;
  }
  const baseUri = process.env.MONGO_URI;
  if (!baseUri) {
    throw new Error("MONGO_URI (or MONGO_TEST_URI) must be configured in server/.env");
  }
  const parsed = new URL(baseUri);
  const currentDb = parsed.pathname.replace(/^\//, "");
  if (currentDb === ISOLATED_DB_NAME) {
    return baseUri;
  }
  parsed.pathname = `/${ISOLATED_DB_NAME}`;
  return parsed.toString();
}

export async function connectIsolatedTestDb() {
  const testUri = buildIsolatedTestUri();
  if (mongoose.connection.readyState === 0) {
    await mongoose.connect(testUri);
  }
  const dbName = mongoose.connection.name;
  if (!process.env.MONGO_TEST_URI && dbName !== ISOLATED_DB_NAME) {
    throw new Error(`Refusing to run destructive test cleanup on non-test DB: ${dbName}`);
  }
  return mongoose.connection;
}

export async function clearTestCollections() {
  const cols = mongoose.connection.collections;
  for (const key of Object.keys(cols)) {
    await cols[key].deleteMany({});
  }
}

export async function closeIsolatedTestDb() {
  if (mongoose.connection.readyState !== 0) {
    await clearTestCollections();
    await mongoose.disconnect();
  }
}

export async function startIsolatedServer() {
  const server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  return {
    server,
    baseUrl: `http://127.0.0.1:${server.address().port}/api`,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}
