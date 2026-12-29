import { APPLIED_MUTATION_TTL_DAYS } from "@pantry/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { appliedMutations } from "../../src/db/schema/applied-mutations.js";
import { sessions } from "../../src/db/schema/sessions.js";
import { startCleanupJob } from "../../src/jobs/cleanup.js";
import {
  createHarness,
  MAIN_TENANT_ID,
  makeUser,
  silentLogger,
  type Harness,
} from "../helpers/harness.js";

const MS_PER_DAY = 86_400_000;

describe("cleanup job", () => {
  let harness: Harness;

  beforeAll(async () => {
    harness = await createHarness();
  });
  afterAll(() => harness.close());
  beforeEach(() => harness.reset());

  it("sweeps the applied mutations past their retention at boot", async () => {
    const userId = await makeUser(harness, MAIN_TENANT_ID);
    const daysAgo = (days: number) => new Date(Date.now() - days * MS_PER_DAY);
    await harness.db.insert(appliedMutations).values([
      { id: "old", userId, appliedAt: daysAgo(APPLIED_MUTATION_TTL_DAYS + 1) },
      { id: "kept", userId, appliedAt: daysAgo(APPLIED_MUTATION_TTL_DAYS - 1) },
    ]);

    // Stopping waits for the run in flight, the one started at boot.
    const stop = startCleanupJob(harness.db, silentLogger());
    await stop();

    expect(
      await harness.db
        .select({ id: appliedMutations.id })
        .from(appliedMutations),
    ).toEqual([{ id: "kept" }]);
  });

  it("runs the other sweeps when one fails", async () => {
    const userId = await makeUser(harness, MAIN_TENANT_ID);
    await harness.db.insert(sessions).values({
      id: "expired",
      token: "expired",
      userId,
      expiresAt: new Date(Date.now() - MS_PER_DAY),
    });

    // The mutations sweep comes before the sessions one.
    const db = new Proxy(harness.db, {
      get: (target, key) =>
        key === "delete"
          ? (table: Parameters<typeof target.delete>[0]) => {
              if (table === appliedMutations) throw new Error("sweep blew up");
              return target.delete(table);
            }
          : (Reflect.get(target, key) as unknown),
    });
    const stop = startCleanupJob(db, silentLogger());
    await stop();

    expect(await harness.db.select().from(sessions)).toEqual([]);
  });
});
