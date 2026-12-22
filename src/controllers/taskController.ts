import { Response } from "express";
import { AuthenticatedRequest } from "../types/auth";
import {
  createTaskSchema,
  updateTaskSchema,
} from "../validators/taskValidator";
import {
  createTask,
  getTasks,
  getTaskById,
  updateTask,
  deleteTask,
  completeTask,
  restoreTask,
  duplicateTask,
} from "../services/taskService";
const userId = (req: AuthenticatedRequest) => req.user?.userId || null;
const taskId = (req: AuthenticatedRequest) =>
  typeof req.params.id === "string"
    ? req.params.id
    : Array.isArray(req.params.id)
      ? req.params.id[0]
      : null;
export async function create(req: AuthenticatedRequest, res: Response) {
  try {
    const uid = userId(req);
    if (!uid)
      return res
        .status(401)
        .json({ success: false, message: "Authentication required" });
    const parsed = createTaskSchema.safeParse(req.body);
    if (!parsed.success)
      return res
        .status(400)
        .json({
          success: false,
          message: "Invalid task data",
          errors: parsed.error.issues,
        });
    const task = await createTask(
      {
        ...parsed.data,
        dueDate: parsed.data.dueDate
          ? new Date(parsed.data.dueDate)
          : undefined,
      },
      uid,
    );
    if (task.status === "completed" && !task.completedAt) {
      task.completedAt = new Date();
      await task.save();
    }
    return res
      .status(201)
      .json({
        success: true,
        message: "Task created successfully",
        data: { task },
      });
  } catch (e) {
    console.error("create task");
    return res
      .status(500)
      .json({ success: false, message: "Unable to create task" });
  }
}
export async function list(req: AuthenticatedRequest, res: Response) {
  try {
    const uid = userId(req);
    if (!uid)
      return res
        .status(401)
        .json({ success: false, message: "Authentication required" });
    const page = Math.max(1, Number(req.query.page) || 1),
      limit = Math.min(100, Math.max(1, Number(req.query.limit) || 10));
    const r = await getTasks({
      userId: uid,
      page,
      limit,
      search:
        typeof req.query.search === "string" ? req.query.search : undefined,
      status:
        typeof req.query.status === "string" ? req.query.status : undefined,
      priority:
        typeof req.query.priority === "string" ? req.query.priority : undefined,
      category:
        typeof req.query.category === "string" ? req.query.category : undefined,
      sortBy:
        typeof req.query.sortBy === "string" ? req.query.sortBy : "createdAt",
      order: req.query.order === "asc" ? "asc" : "desc",
    });
    return res.json({ success: true, data: r });
  } catch (e) {
    console.error("list tasks");
    return res
      .status(500)
      .json({ success: false, message: "Unable to retrieve tasks" });
  }
}
async function one(req: AuthenticatedRequest, res: Response) {
  const uid = userId(req),
    id = taskId(req);
  if (!uid)
    return res
      .status(401)
      .json({ success: false, message: "Authentication required" });
  if (!id)
    return res.status(400).json({ success: false, message: "Invalid task ID" });
  const task = await getTaskById(id, uid);
  if (!task)
    return res.status(404).json({ success: false, message: "Task not found" });
  return res.json({ success: true, data: { task } });
}
export async function getOne(req: AuthenticatedRequest, res: Response) {
  try {
    return await one(req, res);
  } catch (e) {
    console.error("get task");
    return res
      .status(500)
      .json({ success: false, message: "Unable to retrieve task" });
  }
}
export async function update(req: AuthenticatedRequest, res: Response) {
  try {
    const uid = userId(req),
      id = taskId(req);
    if (!uid)
      return res
        .status(401)
        .json({ success: false, message: "Authentication required" });
    if (!id)
      return res
        .status(400)
        .json({ success: false, message: "Invalid task ID" });
    const parsed = updateTaskSchema.safeParse(req.body);
    if (!parsed.success)
      return res
        .status(400)
        .json({
          success: false,
          message: "Invalid task data",
          errors: parsed.error.issues,
        });
    const data: any = { ...parsed.data };
    for (const key of Object.keys(data))
      if (!Object.hasOwn(req.body, key)) delete data[key];
    if (data.steps !== undefined) data.doneSteps=[];
    if (parsed.data.dueDate) data.dueDate = new Date(parsed.data.dueDate);
    if (
      data.status === "completed" &&
      (await getTaskById(id, uid))?.status !== "completed"
    )
      data.completedAt = new Date();
    if (data.status && data.status !== "completed") data.completedAt = null;
    const task = await updateTask(id, uid, data);
    if (!task)
      return res
        .status(404)
        .json({ success: false, message: "Task not found" });
    return res.json({
      success: true,
      message: "Task updated successfully",
      data: { task },
    });
  } catch (e) {
    console.error("update task");
    return res
      .status(500)
      .json({ success: false, message: "Unable to update task" });
  }
}
export async function remove(req: AuthenticatedRequest, res: Response) {
  try {
    const uid = userId(req),
      id = taskId(req);
    if (!uid)
      return res
        .status(401)
        .json({ success: false, message: "Authentication required" });
    if (!id)
      return res
        .status(400)
        .json({ success: false, message: "Invalid task ID" });
    const task = await deleteTask(id, uid);
    if (!task)
      return res
        .status(404)
        .json({ success: false, message: "Task not found" });
    return res.json({ success: true, message: "Task deleted successfully" });
  } catch (e) {
    console.error("delete task");
    return res
      .status(500)
      .json({ success: false, message: "Unable to delete task" });
  }
}
export async function complete(req: AuthenticatedRequest, res: Response) {
  try {
    const uid = userId(req),
      id = taskId(req);
    if (!uid)
      return res
        .status(401)
        .json({ success: false, message: "Authentication required" });
    if (!id)
      return res
        .status(400)
        .json({ success: false, message: "Invalid task ID" });
    const task = await completeTask(id, uid);
    if (!task)
      return res
        .status(404)
        .json({ success: false, message: "Task not found" });
    return res.json({
      success: true,
      message: "Task completed",
      data: { task },
    });
  } catch (e) {
    console.error("complete task");
    return res
      .status(500)
      .json({ success: false, message: "Unable to complete task" });
  }
}
export async function restore(req: AuthenticatedRequest, res: Response) {
  try {
    const uid = userId(req),
      id = taskId(req);
    if (!uid)
      return res
        .status(401)
        .json({ success: false, message: "Authentication required" });
    if (!id)
      return res
        .status(400)
        .json({ success: false, message: "Invalid task ID" });
    const task = await restoreTask(id, uid);
    if (!task)
      return res
        .status(404)
        .json({ success: false, message: "Task not found" });
    return res.json({
      success: true,
      message: "Task restored",
      data: { task },
    });
  } catch (e) {
    console.error("restore task");
    return res
      .status(500)
      .json({ success: false, message: "Unable to restore task" });
  }
}
export async function duplicate(req: AuthenticatedRequest, res: Response) {
  try {
    const uid = userId(req),
      id = taskId(req);
    if (!uid)
      return res
        .status(401)
        .json({ success: false, message: "Authentication required" });
    if (!id)
      return res
        .status(400)
        .json({ success: false, message: "Invalid task ID" });
    const task = await duplicateTask(id, uid);
    if (!task)
      return res
        .status(404)
        .json({ success: false, message: "Task not found" });
    return res
      .status(201)
      .json({
        success: true,
        message: "Task duplicated successfully",
        data: { task },
      });
  } catch (e) {
    console.error("duplicate task");
    return res
      .status(500)
      .json({ success: false, message: "Unable to duplicate task" });
  }
}
