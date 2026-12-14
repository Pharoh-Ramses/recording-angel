import { expect, test } from "bun:test";
import { createClient } from "@libsql/client";
import { createRooms } from "../src/rooms";
import { openStore } from "../src/store";

test("a listener joining during a resume does not see the superseded idle deadline", async () => {
  let now = 0;
  const store = await openStore(createClient({ url: "file::memory:" }), now);
  const committed = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const rooms = await createRooms(
    {
      demo: false,
      verifyOwner: async () => null,
      provider: async () => null,
      store: {
        ...store,
        async status(code, status, deadline) {
          await store.status(code, status, deadline);
          if (status === "live") {
            committed.resolve();
            await release.promise;
          }
        },
      },
    },
    () => now,
  );
  try {
    const { code } = await rooms.create({ title: "Meeting", source: "en", target: "es" }, "owner");
    const room = rooms.owned(code, "owner");
    await rooms.control(room, "paused");
    now = 20 * 60_000 - 1;
    const resume = rooms.control(room, "live");
    await committed.promise;
    now++;
    const statuses: string[] = [];
    rooms.attach(code, {
      host: false,
      send(event) {
        if (event.type === "snapshot") statuses.push(event.session.status);
        if (event.type === "status") statuses.push(event.status);
      },
      close() {
        statuses.push("closed");
      },
    });
    release.resolve();
    await resume;
    await room.mutations;
    expect(statuses).not.toContain("ended");
    expect(statuses.at(-1)).toBe("live");
  } finally {
    release.resolve();
    rooms.stop();
    store.close();
  }
});
