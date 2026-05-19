import Anthropic from "@anthropic-ai/sdk";
import { readdirSync, readFileSync, writeFileSync } from "fs";
import { join } from "path";
import { createContext, runInContext } from "vm";

const ANTHROPIC_KEY = readFileSync(".env", "utf8").match(/ANTHROPIC_KEY=(.+)/)[1].trim();
const SOLUTIONS_DIR = "./solutions";
const MODEL = "claude-opus-4-6-20250514";
const CONCURRENCY = 10;

const client = new Anthropic({ apiKey: ANTHROPIC_KEY });
const data = JSON.parse(readFileSync("./questions.json", "utf8"));
const qMap = new Map();
data.uniqueBySignature.forEach(q => {
  const name = q.signature.match(/function\s+(\w+)/)?.[1];
  if (name) qMap.set(name, q);
});

// Find failed / invalid solutions
const files = readdirSync(SOLUTIONS_DIR).filter(f => f.endsWith(".json"));
const toRetry = [];

for (const file of files) {
  const sol = JSON.parse(readFileSync(join(SOLUTIONS_DIR, file), "utf8"));
  const funcName = file.replace(".json", "");

  if (sol.error) {
    toRetry.push({ file, funcName, reason: "API error", sol });
    continue;
  }

  try {
    const ctx = createContext({});
    runInContext(sol.solution, ctx);
    if (typeof ctx[funcName] !== "function") {
      toRetry.push({ file, funcName, reason: "function not found", sol });
    }
  } catch (e) {
    toRetry.push({ file, funcName, reason: `parse error: ${e.message}`, sol });
  }
}

console.log(`Found ${toRetry.length} solutions to retry with ${MODEL}\n`);

async function retryOne({ file, funcName, reason, sol }) {
  const q = qMap.get(funcName);
  if (!q) {
    console.log(`  ${funcName}: no question found, skipping`);
    return;
  }

  const isCompetitive = !q.difficulty || q.difficulty === "";
  const prompt = isCompetitive
    ? `Solve this competitive programming problem. The function takes a single string \`input\` and returns a string.

PROBLEM:
${q.sampleText}

STARTER CODE:
${q.starterCode}

Output ONLY the complete JavaScript function. No markdown, no backticks, no explanation.`
    : `Solve this JavaScript problem. Previous attempt failed (${reason}).

PROBLEM: ${q.title}
DIFFICULTY: ${q.difficulty}
DESCRIPTION: ${q.sampleText}

STARTER CODE:
${q.starterCode}

${sol.solution !== q.starterCode ? `PREVIOUS ATTEMPT (failed):\n${sol.solution}\n` : ""}
Output ONLY the complete JavaScript function. No markdown, no backticks, no explanation. Be very careful with syntax.`;

  const start = Date.now();
  try {
    const response = await client.messages.create({
      model: MODEL,
      max_tokens: 4096,
      temperature: 0,
      messages: [{ role: "user", content: prompt }],
    });

    let code = response.content[0].text.trim();
    if (code.startsWith("```")) {
      code = code.replace(/^```(?:javascript|js)?\n?/, "").replace(/\n?```$/, "");
    }

    const elapsed = Date.now() - start;
    writeFileSync(join(SOLUTIONS_DIR, file), JSON.stringify({
      signature: q.signature,
      title: q.title || funcName,
      difficulty: q.difficulty || "competitive",
      model: MODEL,
      solveTimeMs: elapsed,
      solution: code.trim(),
      retried: true,
    }, null, 2));

    console.log(`  ${funcName}: retried OK (${elapsed}ms)`);
  } catch (err) {
    console.error(`  ${funcName}: retry FAILED - ${err.message}`);
  }
}

// Run retries with concurrency
let running = 0;
let idx = 0;
let done = 0;

if (toRetry.length === 0) {
  console.log("Nothing to retry!");
  process.exit(0);
}

await new Promise(resolve => {
  function launch() {
    while (running < CONCURRENCY && idx < toRetry.length) {
      const item = toRetry[idx++];
      running++;
      retryOne(item).then(() => {
        running--;
        done++;
        if (done === toRetry.length) resolve();
        else launch();
      });
    }
  }
  launch();
});

console.log(`\nRetry complete. Run validate.mjs to check.`);
