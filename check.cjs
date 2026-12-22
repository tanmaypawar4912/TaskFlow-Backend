const test = require("node:test"),
  assert = require("node:assert/strict");
const {
  plan,
  summary,
  settings,
  quiet,
  gemini,
} = require("./dist/intelligence");
const { DateTime } = require("luxon");
const now = DateTime.fromISO("2030-03-01T08:00:00Z", { zone: "UTC" });
const p = settings.parse({ zone: "UTC", to: 11 });
const a = {
  title: "A",
  priority: "high",
  status: "todo",
  minutes: 30,
  _id: "a",
};
test("slot selection protects existing blocks, breaks and work hours", () => {
  const r = plan(
    [
      { ...a, start: now.plus({ hours: 1 }).toJSDate() },
      { ...a, _id: "b" },
      { ...a, _id: "c", minutes: 120 },
    ],
    p,
    "2030-03-01",
    false,
    +now,
  );
  assert.equal(r.proposals.length, 1);
  assert.equal(r.proposals[0].start.toISOString(), "2030-03-01T09:40:00.000Z");
  assert.equal(r.skipped.length, 1);
});
test("quiet hours cross midnight and invalid settings rejected", () => {
  assert(quiet(p, 1) && quiet(p, 23) && !quiet(p, 12));
  assert(!settings.safeParse({ from: 18, to: 8 }).success);
  assert(!settings.safeParse({ zone: "Invalid/Location" }).success);
});
test("weekly activity omits stale completions on reopened tasks", () => {
  const r = summary([{ ...a, completedAt: now.toJSDate() }], [], now);
  assert.equal(r.finished, 0);
  assert.equal(r.onTime, null);
  assert.equal(r.best, null);
});
test("Gemini adapter accepts two tasks, rejects invalid provider data and handles outages", async () => {
  process.env.GEMINI_API_KEY = "local-test";
  process.env.GEMINI_MODEL = "test";
  const sample = {
    title: "A",
    priority: "high",
    description: "",
    category: "Study",
    steps: [],
    tags: [],
    minutes: 30,
    start: now.toISO(),
    dueDate: now.plus({ hours: 1 }).toISO(),
  };
  const response = (tasks) =>
    Response.json({
      candidates: [
        {
          content: {
            parts: [{ text: JSON.stringify({ answer: "ok", tasks }) }],
          },
        },
      ],
    });
  const ask = () => gemini("notes", now, summary([], [], now), false);
  global.fetch = async () => response([sample, { ...sample, title: "B" }]);
  assert.equal((await ask()).tasks.length, 2);
  global.fetch = async () => response([{ ...sample, minutes: -1 }]);
  await assert.rejects(ask());
  global.fetch = async () => new Response("", { status: 503 });
  await assert.rejects(ask());
});
test("AI ordering validates permutations and sends no titles", async () => {
  const { modelOrder } = require("./dist/intelligence");
  let order = [1, 0];
  global.fetch = async (_, opts) => {
    assert(!opts.body.includes("secret task"));
    return Response.json({
      candidates: [
        { content: { parts: [{ text: JSON.stringify({ order }) }] } },
      ],
    });
  };
  const rank = () =>
    modelOrder([a, { ...a, title: "secret task" }], p, now, "2030-03-01");
  assert.deepEqual(await rank(), order);
  order = [1, 1];
  await assert.rejects(rank());
});
