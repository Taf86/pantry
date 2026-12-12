import { JOIN_EVENT, Role, listRoom, type ServerEvent } from "@pantry/shared";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from "vitest";
import type { Socket } from "socket.io-client";

import { listMembers } from "../../src/db/schema/list-members.js";
import { lists } from "../../src/db/schema/lists.js";
import {
  createHarness,
  MAIN_TENANT_ID,
  makeUser,
  type Harness,
} from "../helpers/harness.js";
import {
  collect,
  createRealtimeHarness,
  settle,
  type RealtimeHarness,
} from "../helpers/realtime.js";

describe("the realtime bus", () => {
  let harness: Harness;
  let rt: RealtimeHarness;
  let marco: string;
  let anna: string;
  let listId: string;
  let otherListId: string;

  const makeList = async (members: Array<[string, number]>) => {
    const id = crypto.randomUUID();
    await harness.db.insert(lists).values({
      id,
      tenantId: MAIN_TENANT_ID,
      name: "Spesa",
      createdBy: marco,
    });
    for (const [userId, permissions] of members) {
      await harness.db
        .insert(listMembers)
        .values({ listId: id, userId, tenantId: MAIN_TENANT_ID, permissions });
    }
    return id;
  };

  const anEvent = (id: string) =>
    ({ type: "list.deleted", listId: id }) as const;

  beforeAll(async () => {
    harness = await createHarness();
  });

  afterAll(async () => {
    await harness.close();
  });

  beforeEach(async () => {
    await harness.reset();
    marco = await makeUser(harness, MAIN_TENANT_ID, { status: "active" });
    anna = await makeUser(harness, MAIN_TENANT_ID, { status: "active" });
    listId = await makeList([
      [marco, Role.Owner],
      [anna, Role.Shopper],
    ]);
    otherListId = await makeList([[marco, Role.Owner]]);
    rt = await createRealtimeHarness(harness);
  });

  afterEach(async () => {
    await rt.close();
  });

  describe("the handshake", () => {
    it("refuses a socket carrying no session", async () => {
      const socket = rt.openAnonymous();
      const failure = await new Promise<Error>((resolve) => {
        socket.once("connect_error", resolve);
      });

      expect(failure.message).toBe("unauthorized");
    });

    it("refuses a socket whose account is suspended", async () => {
      await rt.close();
      rt = await createRealtimeHarness(harness, {
        statusOf: () => "suspended",
      });

      await expect(rt.open(marco)).rejects.toThrow(/unauthorized/i);
    });

    it("accepts a socket carrying an active session", async () => {
      await expect(rt.open(marco)).resolves.toBeDefined();
    });
  });

  describe("joining a room", () => {
    it("delivers an event only to the room of its list", async () => {
      const socket = await rt.open(marco);
      const received = collect(socket);
      socket.emit(JOIN_EVENT, { lists: [listId] });
      await settle();

      rt.realtime.bus.publish(anEvent(otherListId));
      await settle();

      expect(received).toEqual([]);

      rt.realtime.bus.publish(anEvent(listId));
      await settle();

      expect(received).toEqual([anEvent(listId)]);
    });

    it("delivers catalog changes to every socket of the tenant", async () => {
      const marcoSocket = collect(await rt.open(marco));
      const annaSocket = collect(await rt.open(anna));
      const event: ServerEvent = {
        type: "product.upserted",
        tenantId: MAIN_TENANT_ID,
        productIds: [crypto.randomUUID()],
      };

      rt.realtime.bus.publish(event);
      rt.realtime.bus.publish({ ...event, tenantId: "another-tenant" });
      await settle();

      expect(marcoSocket).toEqual([event]);
      expect(annaSocket).toEqual([event]);
    });

    it("refuses a socket that joins a list it cannot read", async () => {
      const stranger = await makeUser(harness, MAIN_TENANT_ID, {
        status: "active",
      });
      const socket = await rt.open(stranger);
      const received = collect(socket);

      socket.emit(JOIN_EVENT, { lists: [listId] });
      await settle();
      rt.realtime.bus.publish(anEvent(listId));
      await settle();

      expect(received).toEqual([]);
    });

    it("lets a shopper into the room, because reading is all a room is", async () => {
      const socket = await rt.open(anna);
      const received = collect(socket);

      socket.emit(JOIN_EVENT, { lists: [listId] });
      await settle();
      rt.realtime.bus.publish(anEvent(listId));
      await settle();

      expect(received).toEqual([anEvent(listId)]);
    });

    it("keeps the authorized lists of a join that also names one it cannot read", async () => {
      const socket = await rt.open(anna);
      const received = collect(socket);

      socket.emit(JOIN_EVENT, { lists: [listId, otherListId] });
      await settle();
      rt.realtime.bus.publish(anEvent(listId));
      rt.realtime.bus.publish(anEvent(otherListId));
      await settle();

      expect(received).toEqual([anEvent(listId)]);
    });

    it("ignores a malformed join instead of dropping the socket", async () => {
      const socket = await rt.open(marco);
      socket.emit(JOIN_EVENT, { lists: "not an array" });
      await settle();

      expect(socket.connected).toBe(true);
    });

    it("delivers to every socket in the room", async () => {
      const first = await rt.open(marco);
      const second = await rt.open(anna);
      const a = collect(first);
      const b = collect(second);
      first.emit(JOIN_EVENT, { lists: [listId] });
      second.emit(JOIN_EVENT, { lists: [listId] });
      await settle();

      rt.realtime.bus.publish(anEvent(listId));
      await settle();

      expect([a, b]).toEqual([[anEvent(listId)], [anEvent(listId)]]);
    });
  });

  describe("revoking", () => {
    it("stops delivering to a member who has been removed", async () => {
      const socket = await rt.open(anna);
      const received = collect(socket);
      socket.emit(JOIN_EVENT, { lists: [listId] });
      await settle();

      rt.realtime.bus.revoke(listId, anna);
      await settle();
      rt.realtime.bus.publish(anEvent(listId));
      await settle();

      expect(received).toEqual([]);
    });

    it("leaves the other members of the room alone", async () => {
      const staying = await rt.open(marco);
      const leaving = await rt.open(anna);
      const kept = collect(staying);
      staying.emit(JOIN_EVENT, { lists: [listId] });
      leaving.emit(JOIN_EVENT, { lists: [listId] });
      await settle();

      rt.realtime.bus.revoke(listId, anna);
      await settle();
      rt.realtime.bus.publish(anEvent(listId));
      await settle();

      expect(kept).toEqual([anEvent(listId)]);
    });

    it("does not disconnect the socket it revoked", async () => {
      const socket = await rt.open(anna);
      socket.emit(JOIN_EVENT, { lists: [listId] });
      await settle();

      rt.realtime.bus.revoke(listId, anna);
      await settle();

      expect(socket.connected).toBe(true);
    });
  });

  describe("the user room", () => {
    const memberChanged = (userId: string, permissions: number | null) =>
      ({ type: "list.member.changed", listId, userId, permissions }) as const;

    it("tells a member they were added to a list whose room they never joined", async () => {
      const newcomer = await makeUser(harness, MAIN_TENANT_ID, {
        status: "active",
      });
      const socket = await rt.open(newcomer);
      const received = collect(socket);
      await settle();

      rt.realtime.bus.publish(memberChanged(newcomer, Role.Shopper));
      await settle();

      expect(received).toEqual([memberChanged(newcomer, Role.Shopper)]);
    });

    it("delivers once to a member who is in both rooms", async () => {
      const socket = await rt.open(anna);
      const received = collect(socket);
      socket.emit(JOIN_EVENT, { lists: [listId] });
      await settle();

      rt.realtime.bus.publish(memberChanged(anna, Role.Owner));
      await settle();

      expect(received).toEqual([memberChanged(anna, Role.Owner)]);
    });

    it("reaches every socket of that user", async () => {
      const phone = await rt.open(anna);
      const laptop = await rt.open(anna);
      const a = collect(phone);
      const b = collect(laptop);
      await settle();

      rt.realtime.bus.publish(memberChanged(anna, null));
      await settle();

      expect([a, b]).toEqual([
        [memberChanged(anna, null)],
        [memberChanged(anna, null)],
      ]);
    });

    it("keeps a change about someone else away from a user outside the list", async () => {
      const stranger = await makeUser(harness, MAIN_TENANT_ID, {
        status: "active",
      });
      const socket = await rt.open(stranger);
      const received = collect(socket);
      await settle();

      rt.realtime.bus.publish(memberChanged(anna, Role.Owner));
      await settle();

      expect(received).toEqual([]);
    });

    it("still reaches the removed member after their list room is revoked", async () => {
      const socket = await rt.open(anna);
      const received = collect(socket);
      socket.emit(JOIN_EVENT, { lists: [listId] });
      await settle();

      rt.realtime.bus.publish(memberChanged(anna, null));
      rt.realtime.bus.revoke(listId, anna);
      await settle();
      rt.realtime.bus.publish(anEvent(listId));
      await settle();

      expect(received).toEqual([memberChanged(anna, null)]);
    });
  });

  describe("closing sockets when a session ends", () => {
    const closed = (socket: Socket): Promise<string> =>
      new Promise((resolve) => {
        socket.once("disconnect", (reason) => {
          resolve(reason);
        });
      });

    it("closes every socket of a user, and only theirs", async () => {
      const phone = await rt.open(anna, "phone");
      const laptop = await rt.open(anna, "laptop");
      const other = await rt.open(marco);
      const reasons = Promise.all([closed(phone), closed(laptop)]);

      rt.realtime.bus.disconnectUser(anna);

      expect(await reasons).toEqual([
        "io server disconnect",
        "io server disconnect",
      ]);
      await settle();
      expect(other.connected).toBe(true);
    });

    it("closes the sockets of one session and leaves the user's others open", async () => {
      const phone = await rt.open(anna, "phone");
      const laptop = await rt.open(anna, "laptop");
      const reason = closed(phone);

      rt.realtime.bus.disconnectSession("phone");

      expect(await reason).toBe("io server disconnect");
      await settle();
      expect(laptop.connected).toBe(true);
    });

    it("stops delivering list events to a socket it closed", async () => {
      const socket = await rt.open(anna);
      const received = collect(socket);
      socket.emit(JOIN_EVENT, { lists: [listId] });
      await settle();

      rt.realtime.bus.disconnectUser(anna);
      await settle();
      rt.realtime.bus.publish(anEvent(listId));
      await settle();

      expect(received).toEqual([]);
    });

    describe("on expiry", () => {
      const sessions = new Map<string, Date | null>();

      beforeEach(async () => {
        sessions.clear();
        await rt.close();
        rt = await createRealtimeHarness(harness, {
          sessionOf: (id) => {
            const expiresAt = sessions.get(id);
            return expiresAt ? { expiresAt } : null;
          },
        });
      });

      const inMs = (ms: number) => new Date(Date.now() + ms);

      it("closes the socket when its session runs out", async () => {
        sessions.set("short", inMs(300));
        const socket = await rt.open(anna, "short");

        expect(await closed(socket)).toBe("io server disconnect");
      });

      it("keeps the socket open when the session was refreshed meanwhile", async () => {
        sessions.set("refreshed", inMs(300));
        const socket = await rt.open(anna, "refreshed");
        sessions.set("refreshed", inMs(60_000));

        await settle(600);

        expect(socket.connected).toBe(true);
      });

      it("refuses a socket whose session has already run out", async () => {
        sessions.set("stale", inMs(-1000));

        await expect(rt.open(anna, "stale")).rejects.toThrow(/unauthorized/i);
      });
    });
  });

  describe("what the bus is", () => {
    it("names the room after the list", () => {
      expect(listRoom(listId)).toBe(`list:${listId}`);
    });

    it("delivers nothing to a socket that joined nothing", async () => {
      const socket = await rt.open(marco);
      const received = collect(socket);
      await settle();

      rt.realtime.bus.publish(anEvent(listId));
      await settle();

      expect(received).toEqual([]);
    });
  });
});
