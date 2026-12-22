import { model, Schema } from "mongoose";
import User from "./models/User";
import Task from "./models/Task";
import { DateTime as DT } from "luxon";
import { settings, ranked, quiet, summary } from "./intelligence";

export const Profile = model(
  "Workspace",
  new Schema({
    user: { type: String, required: true, unique: true },
    options: Schema.Types.Mixed,
    lock: Date,
  }),
);
export const Session = model(
  "FocusSession",
  new Schema({
    user: { type: String, index: true },
    token: { type: String, unique: true },
    task: String,
    end: { type: Date, required: true },
    minutes: { type: Number, required: true },
  }),
);
export const Notice = model(
  "Notice",
  new Schema({
    user: { type: String, index: true },
    key: { type: String, unique: true },
    text: String,
    read: { type: Boolean, default: false },
    hidden: { type: Boolean, default: false },
    created: { type: Date, default: Date.now, expires: 7776000 },
  }),
);
export async function notify(user:string,key:string,text:string){
  const result=await Notice.updateOne({key:user+":"+key},{$setOnInsert:{user,text}},{upsert:true});
  if(result.upsertedCount && text.startsWith("Focus complete • ")){
    void import("./Push").then(m=>m.focusPush(user,key)).catch(()=>console.warn("Focus push unavailable"));
  }
}
async function scan(user: string) {
  const profile = await Profile.findOne({ user }),
    p = settings.parse(profile?.options || {}),
    now = DT.now().setZone(p.zone);
  if (quiet(p, now.hour)) return;
  const tasks = await Task.find({ userId: user }),
    pending = ranked(tasks, +now);
  const push = (key:string,msg:string,_frequency?:string)=>notify(user,now.toISODate()+key,msg);
  const due = pending.filter(
    (t) => t.dueDate && +t.dueDate < +now.endOf("day"),
  );
  if (now.hour >= 8 && now.hour < 12) {
    await push(
      "morning",
      "Daily plan • " +
        due.length +
        " due or overdue. " +
        pending
          .slice(0, 3)
          .map((t) => t.title)
          .join(" · "),
      "daily",
    );
    if (pending.length)
      await notify(
        user,
        now.toISODate() + "next",
        "Next suggestion • " +
          pending[0].title +
          " (" +
          pending[0].priority +
          ")",
      );
  }
  for (const t of pending) {
    const left = t.dueDate ? +t.dueDate - +now : Infinity;
    if (left < 0) await push("late" + t._id, "Overdue • " + t.title);
    else if (left <= 3600000)
      await push("soon" + t._id, "Due within one hour • " + t.title);
    else if (["urgent", "high"].includes(t.priority) && now.hour === 10)
      await push("important" + t._id, "High priority • " + t.title);
    if (t.start && +t.start >= +now && +t.start - +now < 900000)
      await notify(
        user,
        "block" + t._id + Number(t.start),
        "Focus starts soon • " + t.title,
      );
  }
  if (now.hour >= 18) {
    const sessions = await Session.find({
      user,
      end: { $gte: now.minus({ days: 7 }).toJSDate() },
    });
    const r = summary(tasks, sessions, now);
    await push(
      "evening",
      "Today • " +
        r.week[6].done +
        " completed, " +
        r.week[6].minutes +
        " focus minutes.",
      "daily",
    );
    if (now.weekday === 7)
      await push(
        "weekly",
        "Weekly report • " +
          r.finished +
          " finished, " +
          r.focus +
          " focus minutes, " +
          r.pending +
          " pending, " +
          r.overdue +
          " overdue.",
        "weekly",
      );
  }
}
let running = false;
export async function tick() {
  if (running) return;
  running = true;
  try {
    for await (const u of User.find({
      "preferences.notifications": { $ne: false },
    })
      .select("_id")
      .cursor()) {
      try {
        await scan(String(u._id));
      } catch {
        console.warn("Reminder scan failed");
      }
    }

  } catch {
    console.warn("Worker unavailable");
  } finally {
    running = false;
  }
}
