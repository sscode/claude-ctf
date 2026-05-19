import Anthropic from "@anthropic-ai/sdk";
import { readFileSync, writeFileSync, mkdirSync } from "fs";
import { join } from "path";

// ── Config ──────────────────────────────────────────────────────────────
const ANTHROPIC_KEY = readFileSync(".env", "utf8").match(/ANTHROPIC_KEY=(.+)/)[1].trim();
const CONCURRENCY = 20;          // parallel API calls
const MODEL_EASY   = "claude-sonnet-4-20250514";
const MODEL_MEDIUM = "claude-sonnet-4-20250514";
const MODEL_HARD   = "claude-opus-4-20250514";
const SOLUTIONS_DIR = "./solutions";

// ── Load questions ──────────────────────────────────────────────────────
const data = JSON.parse(readFileSync("./questions.json", "utf8"));
const questions = data.uniqueBySignature;

console.log(`Loaded ${questions.length} unique questions`);
const byDiff = {};
questions.forEach(q => { byDiff[q.difficulty || "competitive"] = (byDiff[q.difficulty || "competitive"] || 0) + 1; });
console.log("By difficulty:", byDiff);

// ── Anthropic client ────────────────────────────────────────────────────
const client = new Anthropic({ apiKey: ANTHROPIC_KEY });

// ── Prompt builders ─────────────────────────────────────────────────────
function buildPrompt(q) {
  const isCompetitive = !q.difficulty || q.difficulty === "";

  if (isCompetitive) {
    return `You are a competitive programming expert. Solve this problem.

PROBLEM:
${q.sampleText}

STARTER CODE:
${q.starterCode}

IMPORTANT:
- The function takes a single string parameter \`input\` which contains the full input (possibly multi-line).
- Return the answer as a string.
- Parse the input carefully according to the problem description.
- Handle all edge cases.
- Output ONLY the complete function. No explanation, no markdown, no backticks.
- The function must be self-contained (no imports or external dependencies).`;
  }

  return `Solve this JavaScript coding problem. Return ONLY the function implementation.

PROBLEM: ${q.title || ""}
DIFFICULTY: ${q.difficulty}
DESCRIPTION: ${q.sampleText}

STARTER CODE:
${q.starterCode}

RULES:
- Output ONLY the complete JavaScript function. No explanation, no markdown fences, no backticks.
- The function must be self-contained.
- Handle edge cases (empty arrays, zero values, etc.).
- For array/matrix problems, handle the base cases.
- Return the correct type (number, string, boolean, array, object as described).`;
}

function pickModel(q) {
  const d = q.difficulty || "";
  if (d === "easy") return MODEL_EASY;
  if (d === "medium") return MODEL_MEDIUM;
  if (d === "hard") return MODEL_HARD;
  // competitive / unknown -> use opus
  return MODEL_HARD;
}

// ── Extract code from response ──────────────────────────────────────────
function extractCode(text) {
  // Strip markdown fences if present
  let code = text.trim();
  if (code.startsWith("```")) {
    code = code.replace(/^```(?:javascript|js)?\n?/, "").replace(/\n?```$/, "");
  }
  return code.trim();
}

// ── Solve a single question ─────────────────────────────────────────────
async function solveOne(q, index) {
  const start = Date.now();
  const model = pickModel(q);
  const prompt = buildPrompt(q);

  // Derive filename from signature
  const funcName = q.signature.match(/function\s+(\w+)/)?.[1] || `q_${index}`;
  const outPath = join(SOLUTIONS_DIR, `${funcName}.json`);

  try {
    const response = await client.messages.create({
      model,
      max_tokens: 4096,
      temperature: 0,
      messages: [{ role: "user", content: prompt }],
    });

    const raw = response.content[0].text;
    const code = extractCode(raw);
    const elapsed = Date.now() - start;

    // Validate it looks like a function
    if (!code.includes("function")) {
      console.error(`[${index}] ${funcName}: response doesn't contain a function (${elapsed}ms)`);
    }

    const result = {
      signature: q.signature,
      title: q.title || funcName,
      difficulty: q.difficulty || "competitive",
      model,
      solveTimeMs: elapsed,
      solution: code,
    };

    writeFileSync(outPath, JSON.stringify(result, null, 2));
    console.log(`[${index}] ${funcName} (${q.difficulty || "competitive"}) -> ${model.split("-").slice(1,3).join("-")} ${elapsed}ms`);
    return { funcName, success: true, elapsed };

  } catch (err) {
    const elapsed = Date.now() - start;
    console.error(`[${index}] ${funcName}: ERROR ${err.message} (${elapsed}ms)`);

    // Write error file so we know which ones failed
    writeFileSync(outPath, JSON.stringify({
      signature: q.signature,
      title: q.title || funcName,
      difficulty: q.difficulty || "competitive",
      error: err.message,
      solution: q.starterCode,
    }, null, 2));

    return { funcName, success: false, elapsed, error: err.message };
  }
}

// ── Concurrency-limited parallel execution ──────────────────────────────
async function runAll() {
  mkdirSync(SOLUTIONS_DIR, { recursive: true });

  const startTime = Date.now();
  const results = [];
  let running = 0;
  let nextIndex = 0;

  await new Promise((resolve) => {
    function tryLaunch() {
      while (running < CONCURRENCY && nextIndex < questions.length) {
        const i = nextIndex++;
        running++;
        solveOne(questions[i], i).then((r) => {
          results.push(r);
          running--;
          if (results.length === questions.length) {
            resolve();
          } else {
            tryLaunch();
          }
        });
      }
    }
    tryLaunch();
  });

  const totalTime = Date.now() - startTime;
  const successes = results.filter(r => r.success).length;
  const failures = results.filter(r => !r.success).length;
  const avgTime = Math.round(results.reduce((s, r) => s + r.elapsed, 0) / results.length);

  console.log(`\n${"=".repeat(60)}`);
  console.log(`DONE: ${successes}/${questions.length} solved, ${failures} failed`);
  console.log(`Total wall time: ${(totalTime / 1000).toFixed(1)}s`);
  console.log(`Avg per problem: ${avgTime}ms`);
  console.log(`Solutions in: ${SOLUTIONS_DIR}/`);

  if (failures > 0) {
    console.log(`\nFailed:`);
    results.filter(r => !r.success).forEach(r => console.log(`  - ${r.funcName}: ${r.error}`));
  }
}

runAll();
