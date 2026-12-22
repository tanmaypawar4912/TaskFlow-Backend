import mongoose from "mongoose";
import Task, { ITask } from "../models/Task";
export async function createTask(data: Partial<ITask>, userId: string) {
  return Task.create({ ...data, userId: new mongoose.Types.ObjectId(userId) });
}
export async function getTasks(opts: {
  userId: string;
  page: number;
  limit: number;
  search?: string;
  status?: any;
  priority?: any;
  category?: string;
  sortBy?: string;
  order?: "asc" | "desc";
}) {
  const filter: any = { userId: new mongoose.Types.ObjectId(opts.userId) };
  if (opts.search)
    opts.search = opts.search
      .slice(0, 200)
      .replace(/[.*+?^${}()|[\]\\]/g, (c) => "\\" + c);
  if (opts.search)
    filter.$or = [
      { title: { $regex: opts.search, $options: "i" } },
      { description: { $regex: opts.search, $options: "i" } },
      { category: { $regex: opts.search, $options: "i" } },
      { tags: { $elemMatch: { $regex: opts.search, $options: "i" } } },
    ];
  if (opts.status) filter.status = opts.status;
  if (opts.priority) filter.priority = opts.priority;
  if (opts.category) filter.category = opts.category;
  const allowed = ["createdAt", "updatedAt", "dueDate", "title", "priority"];
  const sortBy = allowed.includes(opts.sortBy || "")
    ? opts.sortBy!
    : "createdAt";
  const sortOrder = opts.order === "asc" ? 1 : -1;
  const skip = (opts.page - 1) * opts.limit;
  const [tasks, total] = await Promise.all([
    Task.find(filter)
      .sort({ [sortBy]: sortOrder })
      .skip(skip)
      .limit(opts.limit)
      .lean(),
    Task.countDocuments(filter),
  ]);
  const totalPages = Math.max(1, Math.ceil(total / opts.limit));
  return {
    tasks,
    pagination: {
      page: opts.page,
      limit: opts.limit,
      total,
      totalPages,
      hasNextPage: opts.page < totalPages,
      hasPreviousPage: opts.page > 1,
    },
  };
}
export const getTaskById = (id: string, userId: string) =>
  Task.findOne({ _id: id, userId });
export async function updateTask(id:string,userId:string,data:any){
  const options={returnDocument:"after" as const,runValidators:true};
  if(data.status==="completed"){
    const completedAt=new Date();
    const task=await Task.findOneAndUpdate({_id:id,userId,status:{$ne:"completed"}},{...data,completedAt},options);
    if(task){
      void import("../Push").then(m=>m.taskCompletedPush(userId,id,completedAt)).catch(()=>console.warn("Completion alert unavailable"));
      return task;
    }
    const edits={...data};
    delete edits.status;
    delete edits.completedAt;
    const filter={_id:id,userId,status:"completed" as const};
    return Object.keys(edits).length?Task.findOneAndUpdate(filter,edits,options):Task.findOne(filter);
  }
  return Task.findOneAndUpdate({_id:id,userId},data,options);
}
export const deleteTask = (id: string, userId: string) =>
  Task.findOneAndDelete({ _id: id, userId });
export const completeTask = (id:string,userId:string)=>updateTask(id,userId,{status:"completed"});
export const restoreTask = (id: string, userId: string) =>
  Task.findOneAndUpdate(
    { _id: id, userId },
    { $set: { status: "todo" }, $unset: { completedAt: 1 } },
    { returnDocument: "after" },
  );
export async function duplicateTask(id: string, userId: string) {
  const t = await Task.findOne({ _id: id, userId });
  if (!t) return null;
  return Task.create({
    userId: t.userId,
    minutes: t.minutes,
    steps: t.steps,
    title: `${t.title.slice(0, 193)} (Copy)`,
    description: t.description,
    status: "todo",
    priority: t.priority,
    dueDate: t.dueDate,
    category: t.category,
    tags: [...(t.tags || [])],
  });
}
