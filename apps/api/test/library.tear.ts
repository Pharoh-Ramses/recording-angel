import { choice, expect, host, test } from "@anomaly/tear/mbt";
import { createClient } from "@libsql/client";
import { openStore, type Store } from "../src/store";

const code = "TALKS234";
const token = "a".repeat(43);
type Action = { op: "share" | "revoke" | "remove" | "delete" };
type Snapshot = { ownerLink: boolean; publicLink: boolean; readerToken: string | null; orphan: boolean };

const library = host<Store, Action, null, Snapshot>({
  async open() {
    const store = await openStore(createClient({url:"file::memory:"}), 0);
    await store.create({
      session: {code,title:"Meeting",source:"en",target:"es",status:"live",demo:false,startedAt:1},
      ownerId:"host",captions:[],expiresAt:100,
    });
    await store.saveTalk(code,"reader",2);
    await store.status(code,"ended",3);
    return store;
  },
  async act(store, { op }) {
    if (op === "share" || op === "revoke") await store.setShare(code, "host", op === "share" ? token : null, 4);
    else await store.deleteTalk(code, op === "remove" ? "reader" : "host", 4);
    return null;
  },
  async observe(store) {
    const owner = await store.talk(code, "host", 4);
    const reader = await store.talk(code, "reader", 4);
    return {ownerLink: owner?.shareToken === token, publicLink: !!(await store.sharedTalk(token)),
      readerToken: reader?.shareToken ?? null, orphan: !owner && !!reader};
  },
  close: store => store.close(),
});

export default test<Action, undefined, {library:typeof library}>({
  id: "library-access",
  maxSteps: 10,
  concurrency: 2,
  hosts: {library},
  choices: () => [choice<Action>({op:"share"},3),choice<Action>({op:"revoke"},2),choice<Action>({op:"remove"}),choice<Action>({op:"delete"})],
  act(w, action) {w.hosts.library.send(action);},
  check(w) {
    const { ownerLink, publicLink, readerToken, orphan } = w.snapshots.library;
    expect(publicLink,"share-matches-owner").toEqual(ownerLink);
    expect(readerToken,"reader-has-no-share-token").toEqual(null);
    expect(orphan,"no-access-after-delete").toEqual(false);
  }
});
