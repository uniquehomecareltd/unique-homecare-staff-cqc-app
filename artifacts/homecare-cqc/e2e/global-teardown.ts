import { readFile, unlink } from "node:fs/promises";
import path from "node:path";
import { cleanupManagerFixture, fixturePath, type ManagerFixture } from "./fixture";

const authStatePath = path.resolve(import.meta.dirname, ".auth/manager.json");

export default async function globalTeardown(): Promise<void> {
  let fixture: ManagerFixture;
  try {
    fixture = JSON.parse(await readFile(fixturePath, "utf8")) as ManagerFixture;
  } catch {
    return;
  }
  try {
    await cleanupManagerFixture(fixture);
  } finally {
    await Promise.all([
      unlink(fixturePath).catch(() => undefined),
      unlink(authStatePath).catch(() => undefined),
    ]);
  }
}