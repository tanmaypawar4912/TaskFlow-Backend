const assert = require("node:assert/strict"),
  crypto = require("node:crypto");
const origin = "http://localhost:5000/api";
async function run() {
  let cookie = "";
  async function req(path, method = "GET", body, status = 200) {
    const r = await fetch(origin + path, {
      method,
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const text = await r.text();
    assert.equal(
      r.status,
      status,
      path + " " + r.status + " " + text.slice(0, 160),
    );
    if (r.headers.has("set-cookie"))
      cookie = r.headers.get("set-cookie").split(";")[0];
    return text && r.headers.get("content-type")?.includes("json")
      ? JSON.parse(text)
      : {};
  }
  const credentials = {
    name: "Demo Tester",
    email: crypto.randomUUID() + "@example.test",
    password: crypto.randomUUID(),
  };
  await req("/workspace", "GET", undefined, 401);
  await req("/auth/register", "POST", credentials, 201);
  await req("/auth/me");
  await req("/auth/logout", "POST");
  await req("/auth/me", "GET", undefined, 401);
  await req("/auth/login", "POST", credentials);
  const task = (
    await req(
      "/tasks",
      "POST",
      {
        title: "Review sprint",
        dueDate: new Date(Date.now() - 86400000).toISOString(),
      },
      201,
    )
  ).data.task;
  const path = "/tasks/" + task._id;
  await req(path, "PUT", { priority: "high", status: "in-progress" });
  assert.equal(
    (await req("/tasks?search=sprint&priority=high")).data.tasks.length,
    1,
  );
  await req(path + "/complete", "PATCH");
  await req(path + "/restore", "PATCH");
  const copy = (await req(path + "/duplicate", "POST", {}, 201)).data.task;
  await req("/tasks/" + copy._id, "DELETE");
  const w = "/workspace";
  const data = await req(w);
  await req(w + "/settings", "PUT", { ...data.p, gap: 15 });
  assert.equal((await req(w)).p.gap, 15);
  await req(w + "/settings", "PUT", { ...data.p, zone: "Invalid/Location" }, 400);
  const date = new Date(Date.now() + 172800000).toISOString().slice(0, 10);
  const {
    proposals: [slot],
  } = await req(w + "/plan?late=1&date=" + date);
  assert(!(await req(path)).data.task.start);
  await req(w + "/approve", "POST", slot, 400);
  await req(w + "/approve", "POST", { ...slot, confirm: true }, 201);
  await req(
    w + "/approve",
    "POST",
    {
      start: slot.start,
      minutes: 30,
      draft: { title: "Overlap" },
      confirm: true,
    },
    409,
  );
  assert.match(
    (await req(w + "/ask", "POST", { prompt: "Show my pending tasks" })).answer,
    /Review sprint/,
  );
  await req(w + "/ask", "POST", { prompt: "Generate tasks" }, 503);
  const session = {
    end: Date.now(),
    minutes: 25,
    token: crypto.randomUUID(),
    task: task._id,
  };
  for (let i = 0; i < 2; i++) await req(w + "/focus", "POST", session, 204);
  assert.equal((await req(w)).stats.focus, 25);
  const notes = await req(w + "/inbox");
  assert.equal(notes.length, 1);
  await req(w + "/inbox", "PATCH", { id: "all" }, 204);
  assert((await req(w + "/inbox"))[0].read);
  await req(
    "/auth/register",
    "POST",
    { ...credentials, email: crypto.randomUUID() + "@example.test" },
    201,
  );
  await req(path, "GET", undefined, 404);
  await req(w + "/approve", "POST", { ...slot, confirm: true }, 404);
  assert.equal((await req(w + "/inbox")).length, 0);
  cookie =
    "token=" +
    require("jsonwebtoken").sign(
      { userId: task.userId },
      process.env.JWT_SECRET,
      { expiresIn: -1 },
    );
  await req(w, "GET", undefined, 401);
  console.log("API smoke passed");
}
run().catch((e) => {
  console.error(e);
  process.exit(1);
});
