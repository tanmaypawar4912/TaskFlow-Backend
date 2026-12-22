const test = require("node:test"),
  assert = require("node:assert/strict");
const { gemini, summary } = require("./dist/intelligence");
const now = require("luxon").DateTime.now();
process.env.GEMINI_API_KEY = "fixture";
process.env.GEMINI_MODEL = "fixture";
const ask = () => gemini("test", now, summary([], [], now), false);
const sample = {
  title: "Example",
  priority: "high",
  description: "",
  category: "Study",
  steps: [],
  tags: [],
  minutes: 30,
  start: "2030-03-01T09:00+05:30",
  dueDate: "2030-03-01T10:00+05:30",
};
const ok = (tasks) =>
  Response.json({
    candidates: [
      {
        content: { parts: [{ text: JSON.stringify({ answer: "ok", tasks }) }] },
      },
    ],
  });
test("schema fallback and five previews with timestamps missing seconds", async () => {
  let n = 0;
  global.fetch = async (_, opts) => {
    n++;
    if (n === 1)
      return Response.json(
        { error: { message: "invalid responseMimeType" } },
        { status: 400 },
      );
    assert.equal(JSON.parse(opts.body).generationConfig, undefined);
    return ok(
      Array.from({ length: 5 }, (_, i) => ({ ...sample, title: "Study " + i })),
    );
  };
  const r = await ask();
  assert.equal(r.tasks.length, 5);
  assert.equal(r.tasks[0].start, "2030-03-01T09:00:00+05:30");
  assert.equal(n, 2);
});
test("rejects missing zone and invalid duration", async () => {
  for (const invalid of [{ minutes: -1 }, { start: "2030-03-01T09:00" }]) {
    global.fetch = async () => ok([{ ...sample, ...invalid }]);
    await assert.rejects(ask(), { code: "AI_VALIDATION" });
  }
});
test("distinct status codes with no raw provider payload", async () => {
  for (const status of [400, 403, 404, 429, 503]) {
    global.fetch = async () =>
      Response.json({ error: { message: "sensitive-data" } }, { status });
    await assert.rejects(
      ask(),
      (e) =>
        e.code === "GEMINI_HTTP_" + status &&
        !e.message.includes("sensitive-data"),
    );
  }
  global.fetch = async () => {
    throw new DOMException("test", "TimeoutError");
  };
  await assert.rejects(ask(), { code: "AI_TIMEOUT" });
  global.fetch = async () => Response.json({ candidates: [] });
  await assert.rejects(ask(), { code: "AI_EMPTY" });
});
