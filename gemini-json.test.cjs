const test = require("node:test"),
  assert = require("node:assert/strict");
const { gemini, summary } = require("./dist/intelligence");
const now = require("luxon").DateTime.now();
process.env.GEMINI_API_KEY = "mock";
process.env.GEMINI_MODEL = "mock";
const ask = () => gemini("Create two tasks", now, summary([], [], now), false);
const task = {
  title: "Java",
  priority: "high",
  description: "",
  category: "Study",
  steps: [],
  tags: [],
  minutes: 60,
  start: "2030-03-01T10:00+05:30",
  dueDate: "2030-03-01T11:00+05:30",
};
const good = JSON.stringify({
  answer: "ok",
  tasks: [
    task,
    {
      ...task,
      title: "React",
      minutes: 45,
      start: "2030-03-01T12:00+05:30",
      dueDate: "2030-03-01T12:45+05:30",
    },
  ],
});
const response = (text, finishReason = "STOP") =>
  Response.json({
    candidates: [{ finishReason, content: { parts: [{ text }] } }],
  });
test("invalid JSON regenerates once, only validated tasks returned", async () => {
  let n = 0;
  global.fetch = async (_, o) => {
    if (++n === 1) return response('{"tasks":[SECRET');
    assert(!o.body.includes("SECRET"));
    return response(good);
  };
  assert.deepEqual(
    (await ask()).tasks.map((t) => t.title),
    ["Java", "React"],
  );
  assert.equal(n, 2);
});
test("double encoded JSON and markdown fences", async () => {
  for (const value of [
    JSON.stringify(good),
    "\x60\x60\x60json\n" + good + "\n\x60\x60\x60",
  ]) {
    global.fetch = async () => response(value);
    assert.equal((await ask()).tasks.length, 2);
  }
});
test("never saves or accepts partial output and separates bad envelopes", async () => {
  for (const [code, make] of [
    ["AI_ENVELOPE", () => new Response("notjson")],
    ["AI_JSON", () => response(good.slice(0, -1))],
    ["AI_TRUNCATED", () => response(good, "MAX_TOKENS")],
    ["AI_BLOCKED", () => response(good, "SAFETY")],
  ]) {
    let n = 0;
    global.fetch = async () => {
      n++;
      return make();
    };
    await assert.rejects(ask(), { code });
    assert.equal(n, code === "AI_BLOCKED" ? 1 : 2);
  }
});
test("combined failures share a three request limit", async () => {
  let n = 0;
  global.fetch = async () =>
    ++n === 1
      ? new Response("", { status: 503 })
      : n === 2
        ? response("broken")
        : response(good);
  assert.equal((await ask()).tasks.length, 2);
  assert.equal(n, 3);
});
