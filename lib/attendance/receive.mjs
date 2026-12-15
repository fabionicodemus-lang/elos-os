import { createHmac, timingSafeEqual } from "node:crypto";
import { pilotScope, validNumber, validId } from "./pilot.mjs";

const exact = (obj, fields) => obj && typeof obj === "object" && !Array.isArray(obj)
  && Object.keys(obj).length === fields.length && fields.every(key => Object.hasOwn(obj,key));
const maxBytes = 16384;
const base = ["kind","serial","firmware","hardwareId"];
function validPacket(packet) {
  if (!packet || !validNumber(packet.hardwareId) || ![packet.serial,packet.firmware].every(
    x => typeof x === "string" && /^[a-zA-Z0-9_.-]{1,64}$/.test(x))) return false;
  if (packet.kind === "seek") return exact(packet,base);
  if (!(packet.cursor === "0" || validNumber(packet.cursor))) return false;
  if (packet.kind === "fault") return exact(packet,[...base,"cursor","reason"])
    && ["clock","profile","missing_anchor"].includes(packet.reason);
  if (packet.kind !== "page" || !exact(packet,[...base,"cursor","rows"]) ||
      !Array.isArray(packet.rows) || packet.rows.length > 100) return false;
  let prior = BigInt(0);
  for (const row of packet.rows) {
    if (!exact(row,["id","user","time"]) || !validNumber(row.id) || !validNumber(row.user)
        || !validNumber(row.time) || Number(row.time)<946684800 || Number(row.time)>4102444799
        || BigInt(row.id)<=prior) return false;
    prior = BigInt(row.id);
  }
  return true;
}

function reply(status, data) {
  return Response.json(data ?? {ok:false}, {status,headers:{"Cache-Control":"no-store"}});
}

export async function receive(request, commit, env = process.env) {
  const scope = pilotScope(env);
  const key = env.ATTENDANCE_HMAC_HEX;
  if (!scope || env.ATTENDANCE_INGEST !== "enabled" || !/^[a-f0-9]{64}$/.test(key ?? "")) return reply(404);
  const get = name => request.headers.get(name);
  const stamp = get("x-clock-time"), nonce = get("x-clock-nonce"), sig = get("x-clock-signature");
  if (!validId(nonce) || !/^\d{10}$/.test(stamp) || Math.abs(Date.now()/1000-Number(stamp))>90 ||
      !/^[0-9a-f]{64}$/.test(sig)) return reply(401);
  if (get("content-type")?.split(";")[0] !== "application/json" || get("content-encoding")) return reply(415);
  if (Number(get("content-length"))>maxBytes) return reply(413);
  let packet;
  try {
    const chunks = [];
    let size = 0;
    const reader = request.body.getReader();
    for (;;) {
      const {value,done} = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size>maxBytes) { await reader.cancel(); return reply(413); }
      chunks.push(value);
    }
    const bytes = Buffer.concat(chunks);
    const mac = createHmac("sha256",Buffer.from(key,"hex"))
      .update(["clock-v1",scope.d,stamp,nonce,""].join("\n")).update(bytes).digest();
    if (!timingSafeEqual(mac,Buffer.from(sig,"hex"))) return reply(401);
    packet = JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes));
    if (!validPacket(packet)) return reply(400);
  } catch { return reply(400); }
  try {
    const result = await commit({...scope,request_nonce:nonce,packet});
    if (result?.status === "ok") return reply(200,{cursor:result.cursor,added:result.added});
    if (result?.status === "denied") return reply(403);
    if (result?.status === "limited") return reply(429);
    if (["blocked","stale","replay"].includes(result?.status)) return reply(409);
  } catch { /* Não registrar payload, credenciais ou erros internos do banco. */ }
  return reply(503);
}
