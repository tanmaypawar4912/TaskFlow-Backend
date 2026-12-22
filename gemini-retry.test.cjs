const test = require("node:test"),
  assert = require("node:assert/strict");
const { gemini, summary } = require("./dist/intelligence");
const now = require("luxon").DateTime.now();
process.env.GEMINI_API_KEY = "mock";
process.env.GEMINI_MODEL = "mock";
const ask = () => gemini("Study", now, summary([], [], now), false);
test("503 then success without provider schema", async () => {
  let n = 0;
  global.fetch = async (_, opts) => {
    const body = JSON.parse(opts.body);
    assert.deepEqual(body.generationConfig, {
      responseMimeType: "application/json",
    });
    assert(body.systemInstruction.parts[0].text.includes("dueDate"));
    if (++n === 1) return new Response("", { status: 503 });
    return Response.json({
      candidates: [
        { content: { parts: [{ text: '{"answer":"ok","tasks":[]}' }] } },
      ],
    });
  };
  assert.equal((await ask()).answer, "ok");
  assert.equal(n, 2);
});
test("does not bypass Retry-After or retry 429", async () => {
  for (const status of [503, 429]) {
    let n = 0;
    global.fetch = async () => {
      n++;
      return new Response("", { status, headers: { "Retry-After": "120" } });
    };
    await assert.rejects(ask(), { code: "GEMINI_HTTP_" + status });
    assert.equal(n, 1);
  }
});
test("400 format rejection then 503, bounded at three attempts", async () => {
  let n = 0;
  global.fetch = async (_, opts) => {
    if (++n === 1)
      return Response.json(
        { error: { message: "generationConfig responseMimeType" } },
        { status: 400 },
      );
    assert.equal(JSON.parse(opts.body).generationConfig, undefined);
    return new Response("", { status: 503 });
  };
  await assert.rejects(ask(), { code: "GEMINI_HTTP_503" });
  assert.equal(n, 3);
});
