import { createHash } from "node:crypto";
import { Router } from "express";
import { model, Schema } from "mongoose";
import { z } from "zod";
import { DateTime } from "luxon";
import rateLimit from "express-rate-limit";
import protect from "./middleware/authMiddleware";
import type { AuthenticatedRequest } from "./types/auth";
import Task from "./models/Task";
import User from "./models/User";
import { Profile } from "./notifications";
import { settings, quiet } from "./intelligence";
const web = require("web-push");
const Device = model(
  "PushDevice",
  new Schema({
    _id: String,
    user: { type: String, index: true },
    endpoint: String,
    p256dh: String,
    auth: String,
    lead: Number,
    titles: Boolean,
    focus: Boolean,
    reports: Boolean,
    label: String,
    since: Date,
  }),
);
const Pair = model(
  "PushPair",
  new Schema({ _id: String, publicKey: String, privateKey: String }),
);
const Sent = model(
  "PushReceipt",
  new Schema({ _id: String, at: { type: Date, expires: 86400 * 8 } }),
);
let cached: { publicKey: string; privateKey: string } | undefined;
async function keys() {
  if (cached) return cached;
  const id = { _id: "v1" };
  const row =
    (await Pair.findOne(id)) ||
    (await Pair.findOneAndUpdate(
      id,
      { $setOnInsert: web.generateVAPIDKeys() },
      { upsert: true, returnDocument: "after" },
    ));
  if (!row?.privateKey || !row.publicKey)
    throw Error("Key storage unavailable");
  return (cached = { publicKey: row.publicKey, privateKey: row.privateKey });
}
const sub = z.object({
  endpoint: z
    .string()
    .max(2048)
    .refine((v) => {
      try {
        const u = new URL(v);
        return (
          u.protocol === "https:" &&
          !u.port &&
          !u.username &&
          !u.password &&
          !u.hash &&
          [
            "fcm.googleapis.com",
            "updates.push.services.mozilla.com",
            "web.push.apple.com",
          ].includes(u.hostname) &&
          u.pathname.length > 5
        );
      } catch {
        return false;
      }
    }),
  keys: z.object({
    auth: z.string().regex(/^[\w-]{22}$/),
    p256dh: z.string().regex(/^[\w-]{87}$/),
  }),
});
type D = InstanceType<typeof Device>;
async function send(d: D, body: string, path: string, tag: string) {
  const pair = await keys();
  const subject = process.env.CLIENT_URL?.startsWith("https://")
    ? new URL(process.env.CLIENT_URL).origin
    : "https://task-flow-frontend-dusky.vercel.app";
  try {
    await web.sendNotification(
      { endpoint: d.endpoint, keys: { auth: d.auth, p256dh: d.p256dh } },
      JSON.stringify({
        body,
        path,
        tag: createHash("sha256").update(tag).digest("hex"),
      }),
      { TTL: 300, timeout: 7000, vapidDetails: { subject, ...pair } },
    );
  } catch (e: any) {
    if ([404, 410].includes(e.statusCode))
      await Device.deleteOne({ _id: d._id, user: d.user });
    throw Error("Push unavailable");
  }
}
export const push = Router();
push.use(
  protect,
  rateLimit({
    windowMs: 60000,
    limit: 20,
    keyGenerator: (r: AuthenticatedRequest) => r.user!.userId,
  }),
);
push.get("/", async (r: AuthenticatedRequest, res) => {
  const devices = await Device.find({ user: r.user!.userId })
    .select("label lead reports focus since titles")
    .lean();
  res
    .set("Cache-Control", "no-store")
    .json({ key: (await keys()).publicKey, devices });
});
push.post("/", async (r: AuthenticatedRequest, res) => {
  const parsed = z
    .object({
      sub,
      lead: z.union([
        z.literal(5),
        z.literal(10),
        z.literal(15),
        z.literal(30),
      ]),
      titles: z.boolean().default(false),
      focus: z.boolean(),
      reports: z.boolean(),
      label: z.enum(["Mobile", "Desktop"]),
    })
    .safeParse(r.body);
  if (!parsed.success)
    return res
      .status(400)
      .json({ message: "Unsupported push service or settings." });
  const user = r.user!.userId;
  const { sub: s, ...options } = parsed.data;
  const id = s.keys.p256dh;
  if (
    !(await Device.exists({ _id: id, user })) &&
    (await Device.countDocuments({ user })) >= 5
  )
    return res.sendStatus(409);
  try {
    await Device.findOneAndUpdate(
      { _id: id, user },
      {
        $set: { ...options, endpoint: s.endpoint, ...s.keys },
        $setOnInsert: { since: new Date() },
      },
      { upsert: true },
    );
  } catch {
    return res.sendStatus(409);
  }
  res.sendStatus(204);
});
push.delete("/:id", async (r: AuthenticatedRequest, res) => {
  await Device.deleteOne({ _id: r.params.id, user: r.user!.userId });
  res.sendStatus(204);
});
const active = (user: string) =>
  User.exists({ _id: user, "preferences.notifications": { $ne: false } });
push.post(
  "/test",
  rateLimit({ limit: 4, windowMs: 60000 }),
  async (r: AuthenticatedRequest, res) => {
    const user = r.user!.userId;
    const d = await Device.findOne({ _id: String(r.body?.id), user });
    if (!d || !(await active(user))) return res.sendStatus(409);
    try {
      await send(d, "Your test notification arrived.", "/settings", "test");
      res.sendStatus(204);
    } catch {
      res.sendStatus(502);
    }
  },
);
async function once(d: D, tag: string, body: string, path = "/tasks") {
  const id = d._id + "|" + tag;
  const result = await Sent.updateOne(
    { _id: id },
    { $setOnInsert: { at: new Date() } },
    { upsert: true },
  );
  if (result.upsertedCount)
    try {
      await send(d, body, path, tag);
    } catch {
      console.warn("Push delivery failed");
    }
}
async function clock(user: string) {
  const p = settings.parse((await Profile.findOne({ user }))?.options || {});
  const now = DateTime.now().setZone(p.zone);
  return now.isValid && !quiet(p, now.hour) && (await active(user))
    ? now
    : null;
}
export async function focusPush(user: string, key: string) {
  const devices = await Device.find({ user, focus: true });
  if (devices.length && (await clock(user)))
    for (const d of devices)
      await once(d, "focus-" + key, "Focus complete. Take a break.", "/focus");
}
function taskMessage(device:D,title:string,message:string){
  return device.titles ? title.replace(/\s+/g,' ').slice(0,100)+' · '+message : message;
}
export async function taskCompletedPush(user:string,id:string,completedAt:Date){
  if(!await clock(user))return;
  const task=await Task.findOne({_id:id,userId:user,status:"completed",completedAt}).select("title");
  if(!task)return;
  for(const d of await Device.find({user})){
    await once(d,"completed-"+id+"-"+Number(completedAt),taskMessage(d,task.title,"Task completed. Great work!"));
  }
}
async function scan(user: string) {
  const now = await clock(user);
  if (!now) return;
  const tasks = await Task.find({
    userId: user,
    status: { $ne: "completed" },
    $or: [
      {
        start: { $gte: new Date(+now - 60000), $lte: new Date(+now + 1800000) },
      },
      {
        dueDate: {
          $gte: new Date(+now - 2100000),
          $lte: new Date(+now + 600000),
        },
      },
    ],
  }).select("start dueDate title");
  for (const d of await Device.find({ user })) {
    for (const t of tasks) {
      const alert = async (time:Date|undefined,offset:number,type:string,message:string)=>{
        if(!time)return;
        const elapsed=+now-(+time-offset*60000);
        if(elapsed<0||elapsed>=(offset===0?2:5)*60000)return;
        const field=type==="soon"||type==="start"?"start":"dueDate";
        const live=await Task.findOne({_id:t._id,userId:user,status:{$ne:"completed"},[field]:time}).select("title");
        if(!live)return;
        await once(d,type+t.id+"-"+Number(time),taskMessage(d,live.title,message));
      };
      const lead=d.lead||15;
      const minutes=(time:Date)=>Math.max(1,Math.ceil((+time-+now)/60000));
      if(t.start)await alert(t.start,lead,"soon","Starts in "+minutes(t.start)+" min.");
      await alert(t.start,0,"start","Time to start your scheduled task.");
      if(t.dueDate)await alert(t.dueDate,10,"due","Deadline in "+minutes(t.dueDate)+" min.");
      await alert(t.dueDate,0,"late","Task overdue. Complete or reschedule it.");
      await alert(t.dueDate,-30,"follow","Still pending 30 minutes after the deadline.");
    }
    if (d.reports && now.minute < 10) {
      const day = now.toISODate();
      if (now.hour === 8)
        await once(d, "plan" + day, "Review your daily plan.", "/planner");
      if (now.hour === 21)
        await once(
          d,
          "summary" + day,
          now.weekday === 7 ? "Review your week." : "Review today’s progress.",
          "/analytics",
        );
    }
  }
}
let busy = false;
export async function pushTick() {
  if (busy) return;
  busy = true;
  try {
    for (const user of await Device.distinct("user"))
      if (user)
        try {
          await scan(user);
        } catch {
          console.warn("Push scan skipped");
        }
  } catch {
    console.warn("Push storage unavailable");
  } finally {
    busy = false;
  }
}
