import { choice, expect, host, test } from "@anomaly/tear/mbt";
import { createClient } from "@libsql/client";
import { wav } from "../../web/lib/audio";
import { createRooms } from "../src/rooms";
import { CAPTION_LIMIT, openStore } from "../src/store";
import { HttpError } from "../src/http";

const code = "WORD2345";
const initial = CAPTION_LIMIT - 1;
type Action = { op: "upload" | "pause" | "resume" | "end" };
type Snapshot = { archived:number; live:number[]; expected:number[] };

async function open() {
  const db = createClient({url:"file::memory:"});
  const store = await openStore(db, 0);
  await store.create({
    session:{code,title:"Meeting",source:"en",target:"es",status:"live",demo:false,startedAt:0},
    ownerId:"host",expiresAt:60000,captions:[]
  });
  await db.execute({sql:`WITH RECURSIVE ids(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM ids WHERE i < ?)
    INSERT INTO captions(code,id,original,translation) SELECT ?,i,'Welcome','Bienvenidos' FROM ids`,args:[initial,code]});
  const rooms=await createRooms({
    demo:false,store,verifyOwner:async()=>null,
    provider:async()=>({en:"Hello",es:"Hola"})
  },()=>1);
  return {rooms,room:rooms.owned(code,"host"),store};
}

const uploads=host<Awaited<ReturnType<typeof open>>,Action,boolean,Snapshot>({
  open,
  async act({rooms,room},{op}){
    try {
      if(op==="upload"){
        const clip=wav(Float32Array.of(0.3,-0.4));
        await rooms.upload(room,new Request("http://localhost/audio",{method:"POST",body:clip}));
        return true;
      }
      await rooms.control(room,op==="pause"?"paused":op==="resume"?"live":"ended");
    } catch(err) {
      if(!(err instanceof HttpError && err.status===409)) throw err;
    }
    return false;
  },
  async observe({room,store}){
    const archive=await store.talk(code,"host",1);
    const captions=archive!.captions;
    return {archived:captions.length,live:room.captions.map(c=>c.id),
      expected:archive!.talk.status==="ended"?[]:captions.slice(-CAPTION_LIMIT).map(c=>c.id)};
  },
  close({rooms,store}){rooms.stop();store.close();}
});

export default test<Action,{accepted:number},{uploads:typeof uploads}>({
  id:"upload-order",
  maxSteps:10,
  concurrency:2,
  hosts:{uploads},
  state:()=>({accepted:0}),
  choices:()=>[choice<Action>({op:"upload"},6),choice<Action>({op:"pause"},2),choice<Action>({op:"resume"},2),choice<Action>({op:"end"})],
  act(w,a){w.hosts.uploads.send(a);},
  reply(w,_,ok){if(ok) w.state.accepted++;},
  check(w){
    const {archived,live,expected}=w.snapshots.uploads;
    expect(archived,"committed-once-per-ack").toEqual(initial+w.state.accepted);
    expect(live,"public-window-matches-archive").toEqual(expected);
  },
});
