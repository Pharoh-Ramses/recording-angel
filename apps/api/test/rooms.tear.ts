import { assert, choice, expect, host, test } from "@anomaly/tear/mbt";
import { createClient } from "@libsql/client";
import type { Session } from "@angel/protocol";
import { createRooms } from "../src/rooms";
import { openStore, ENDED_RETENTION_MS } from "../src/store";
import { HttpError } from "../src/http";

const minute = 60_000;
const code = "ROOM2345";
type Action = {op:"advance";minutes:number} | {op:"join"|"pause"|"resume"|"end"};
type Reply = {late:boolean;sent:boolean;closed?:number} | null;

async function open() {
  const clock = { time: 0 };
  const now = () => clock.time;
  const store = await openStore(createClient({url:"file::memory:"}), now());
  const session: Session = { code, title:"Meeting", source:"en", target:"es", startedAt:0, status:"live", demo:false };
  await store.create({session,ownerId:"host",expiresAt:20*minute,captions:[]});
  await store.saveCaption(session,20*minute,{id:1,en:"Welcome",es:"Bienvenidos"});
  const rooms = await createRooms({demo:false,store,provider:async()=>null,verifyOwner:async()=>null},now);
  return { rooms, store, clock, room: rooms.owned(code,"host") };
}

const meeting = host<Awaited<ReturnType<typeof open>>,Action,Reply,{listeners:number}>({
  open,
  async act({rooms,clock,room},action) {
    if(action.op==="advance") clock.time += action.minutes*minute;
    else if(action.op==="join") {
      const info: NonNullable<Reply>={late:clock.time >= room.expiresAt + ENDED_RETENTION_MS, sent:false};
      const detach=rooms.attach(code,{host:false,send:()=>{ info.sent=true; },close:status=>{info.closed=status;}});
      detach?.();
      return info;
    } else {
      try {
        await rooms.control(room,action.op==="pause"?"paused":action.op==="resume"?"live":"ended");
      } catch(err) {
        if(!(err instanceof HttpError && err.status===409)) throw err;
      }
    }
    return null;
  },
  async observe({room}) {
    await room.mutations;
    return {listeners:room.listeners};
  },
  close({rooms,store}) {rooms.stop();store.close();},
});

export default test<Action,undefined,{meeting:typeof meeting}>({
  id:"room-lifecycle",
  maxSteps:10,
  concurrency:2,
  hosts:{meeting},
  choices:()=>[choice<Action>({op:"join"},3),choice<Action>({op:"advance",minutes:20}),choice<Action>({op:"advance",minutes:61}),choice<Action>({op:"pause"}),choice<Action>({op:"resume"}),choice<Action>({op:"end"})],
  act(w,a){w.hosts.meeting.send(a);},
  reply(_,sent,reply){
    const result=reply as Reply;
    if(sent.action.op==="join" && result?.late) assert(!result.sent && result.closed===4404,"expired-room-is-private");
  },
  check(w){ expect(w.snapshots.meeting.listeners,"detached-listeners").toEqual(0); }
});
