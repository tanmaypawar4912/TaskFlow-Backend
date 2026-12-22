import { Router } from "express";

import { DateTime as DT } from "luxon";
import { z } from "zod";
import rateLimit from "express-rate-limit";
import protect from "./middleware/authMiddleware";
import type { AuthenticatedRequest as Req } from "./types/auth";
import Task from "./models/Task";
import User from "./models/User";
import { Profile, Session, Notice, notify } from "./notifications";
import {
  settings,
  summary,
  plan,
  gemini,
  ranked,
  modelOrder,
  GeminiFailure,
} from "./intelligence";
import { createTaskSchema } from "./validators/taskValidator";
const r = Router(),
  uid = (req: Req) => req.user!.userId;
r.use(protect);
async function load(user: string) {
  const profile = await Profile.findOne({ user }),
    p = settings.parse(profile?.options || {}),
    now = DT.now().setZone(p.zone);
  const [tasks, sessions] = await Promise.all([
    Task.find({ userId: user }).select("-description -tags -steps"),
    Session.find({
      user,
      end: { $gte: now.minus({ days: 14 }).toJSDate() },
    }).sort({ end: -1 }),
  ]);
  return {
    profile,
    p,
    now,
    tasks,
    sessions,
    stats: summary(tasks, sessions, now),
  };
}
r.get("/", async (req, res) => {
  const user = uid(req),
    { profile, p, now, tasks, sessions, stats } = await load(user);
  res.json({
    p,
    today: now.toISODate(),


    ai: !!(process.env.GEMINI_API_KEY && process.env.GEMINI_MODEL),

    stats,
    sessions,
    tasks: ranked(tasks, +now),
  });
});
r.put("/settings", async (req, res) => {
  const user = uid(req),
    parsed = settings.safeParse(req.body);
  if (!parsed.success)
    return res
      .status(400)
      .json({ message: "Check timezone, timer and work hours." });
  await Profile.updateOne({user},{$set:{options:parsed.data}},{upsert:true});
  res.json({saved:true});
});
r.get("/inbox", async (req, res) => {
  const user = uid(req);
  res.json(
    await Notice.find({ user, hidden: false })
      .sort({ created: -1 })
      .select("text created read")
      .limit(200),
  );
});
r.patch("/inbox", async (req, res) => {
  const { id, clear } = req.body || {};
  if (
    id !== "all" &&
    !z
      .string()
      .regex(/^[a-f0-9]{24}$/)
      .safeParse(id).success
  )
    return res.sendStatus(400);
  await Notice.updateMany(
    { user: uid(req), ...(id === "all" ? {} : { _id: id }) },
    { $set: { read: true, ...(clear === true ? { hidden: true } : {}) } },
  );
  res.sendStatus(204);
});
r.post("/focus", async (req, res) => {
  const user = uid(req),
    x = z
      .object({
        token: z.uuid(),
        end: z
          .number()
          .int()
          .max(Date.now() + 5000)
          .min(Date.now() - 30 * 86400000),
        minutes: z.number().int().min(1).max(180),
        task: z
          .string()
          .regex(/^[a-f0-9]{24}$/)
          .optional(),
      })
      .safeParse(req.body);
  if (!x.success) return res.sendStatus(400);
  if (x.data.task && !(await Task.exists({ _id: x.data.task, userId: user })))
    delete x.data.task;
  const token = user + x.data.token;
  await Session.updateOne(
    { token },
    { $setOnInsert: { ...x.data, user, token } },
    { upsert: true },
  );
  if (await User.exists({ _id: user, "preferences.notifications": true }))
    await notify(
      user,
      token,
      "Focus complete • " + x.data.minutes + " min. Take a break.",
    );
  res.sendStatus(204);
});
r.post(
  "/ask",
  rateLimit({ windowMs: 60000, limit: 10, keyGenerator: (req) => uid(req) }),
  async (req, res) => {
    const input = z
      .string()
      .trim()
      .min(1)
      .max(3000)
      .safeParse(req.body?.prompt);
    if (!input.success) return res.sendStatus(400);
    const { tasks, p, stats, now } = await load(uid(req)),
      q = input.data;
    const pending = ranked(tasks, +now),
      first = pending[0];
    if (/^(show|list|what are).*pending/i.test(q))
      return res.json({
        answer:
          pending.map((t) => t.title + " • " + t.priority).join("\n") ||
          "No pending tasks.",
      });
    if (/^(what|which).*?(next|first)/i.test(q))
      return res.json({
        answer: first
          ? first.title +
            " • " +
            first.priority +
            " priority. " +
            (first.dueDate
              ? "Due " +
                DT.fromJSDate(first.dueDate)
                  .setZone(p.zone)
                  .toFormat("dd LLL HH:mm")
              : "No deadline.")
          : "Nothing pending.",
      });
    if (/^(reschedule|plan my day|schedule my)/i.test(q))
      return res.json({
        answer: "Review your schedule.",
        route: "/planner?late=" + Number(/^reschedule/i.test(q)),
      });
    const report = /weekly.*report|insights/i.test(q);
    if (report && !stats.finished && !stats.focus && !stats.pending)
      return res.json({ answer: "Insufficient recent activity for a report." });
    if (p.ai)
      try {
        return res.json({
          ...(await gemini(q, now, stats, report, p)),
          source: "Gemini",
        });
      } catch (err) {
        const failure =
          err instanceof GeminiFailure
            ? err
            : new GeminiFailure(
                "AI_INTERNAL",
                500,
                "Could not prepare the AI request.",
              );
        console.warn("[TaskFlow AI]", failure.code, failure.message);
        if (!report)
          return res
            .status(failure.status)
            .json({
              code: failure.code,
              message: failure.code + " • " + failure.message,
            });
      }
    if (report)
      return res.json({
        answer:
          "Local report • " +
          stats.finished +
          " finished in 7 days, " +
          stats.previous +
          " in the previous 7. " +
          stats.focus +
          " focus minutes. " +
          stats.overdue +
          " overdue. " +
          (stats.overdue ? "Review overdue work in the planner." : ""),
      });
    res.status(503).json({
      message:
        "Gemini unavailable or disabled. Try pending tasks, next task, weekly report or the planner.",
    });
  },
);
r.get(
  "/plan",
  rateLimit({ windowMs: 60000, limit: 10, keyGenerator: (req) => uid(req) }),
  async (req, res) => {
    const { tasks, p, now } = await load(uid(req));
    const day = String(req.query.date || now.toISODate());
    if (!z.iso.date().safeParse(day).success) return res.sendStatus(400);
    let order: number[] | undefined;
    if (req.query.ai === "1")
      try {
        order = await modelOrder(tasks, p, now, day);
      } catch {}
    res.json({
      ...plan(tasks, p, day, req.query.late === "1", +now, order),
      source: order ? "Gemini priority order" : "Local priority order",
    });
  },
);
r.post("/approve", async (req, res) => {
  const user = uid(req);
  const parsed = z
    .object({
      confirm: z.literal(true),
      id: z
        .string()
        .regex(/^[a-f0-9]{24}$/)
        .optional(),
      start: z.iso.datetime(),
      draft: createTaskSchema.optional(),
      minutes: z.number().int().min(5).max(720),
      dueDate: z.iso.datetime().optional(),
    })
    .safeParse(req.body);
  if (!parsed.success)
    return res
      .status(400)
      .json({ message: "Check title, dates, duration, tags and steps." });
  const x = parsed.data;
  await Profile.updateOne(
    { user },
    { $setOnInsert: { options: settings.parse({}) } },
    { upsert: true },
  );
  const lock = await Profile.findOneAndUpdate(
    { user, $or: [{ lock: null }, { lock: { $lt: new Date() } }] },
    { $set: { lock: new Date(Date.now() + 60000) } },
  );
  if (!lock) return res.sendStatus(409);
  try {
    const p = settings.parse(lock.options || {}),
      s = DT.fromISO(x.start, { zone: p.zone }),
      end = s.plus({ minutes: x.minutes }),
      due = x.dueDate || x.draft?.dueDate;
    if (
      +s < Date.now() ||
      s.hour < p.from ||
      +end > +s.startOf("day").set({ hour: p.to }) ||
      (due && Date.parse(due) < +end)
    )
      return res.status(409).json({
        message:
          "Choose a future block within working hours that ends by the deadline.",
      });
    const others = await Task.find({
      userId: user,
      status: { $ne: "completed" },
      start: { $ne: null },
      ...(x.id ? { _id: { $ne: x.id } } : {}),
    });
    if (
      others.some(
        (t) =>
          +t.start! < +end + p.gap * 60000 &&
          +t.start! + ((t.minutes || 30) + p.gap) * 60000 > +s,
      )
    )
      return res.status(409).json({
        message: "Conflict with a saved block or break. Change the start time.",
      });
    const data = {
      start: s.toJSDate(),
      minutes: x.minutes,
      ...(due ? { dueDate: new Date(due) } : {}),
    };
    if (x.id) {
      const t = await Task.findOne({
        _id: x.id,
        userId: user,
        status: { $ne: "completed" },
      });
      if (!t) return res.sendStatus(404);
      if (!due && t.dueDate && +t.dueDate < +end)
        return res.status(409).json({ message: "Adjust deadline first." });
      Object.assign(t, data);
      await t.save();
    } else if (x.draft)
      await Task.create({ ...x.draft, ...data, status: "todo", userId: user });
    else return res.sendStatus(400);
    res.sendStatus(201);
  } finally {
    await Profile.updateOne({ user }, { $unset: { lock: 1 } });
  }
});
r.patch("/step",async(req,res)=>{
  const parsed=z.object({id:z.string().regex(/^[a-f0-9]{24}$/),index:z.number().int().min(0).max(11),done:z.boolean(),text:z.string().max(200)}).safeParse(req.body);
  if(!parsed.success)return res.status(400).json({message:"Invalid step."});
  const {id,index,done,text}=parsed.data;
  const saved=await Task.findOneAndUpdate({_id:id,userId:uid(req),["steps."+index]:text},
    done?{$addToSet:{doneSteps:index}}:{$pull:{doneSteps:index}},
    {returnDocument:"after"}).select("doneSteps");
  if(!saved)return res.status(404).json({message:"Step changed. Refresh tasks."});
  res.json({doneSteps:saved.doneSteps||[]});
});
export default r;
