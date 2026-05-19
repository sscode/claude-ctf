import { readdirSync, readFileSync } from "fs";
import { join } from "path";
import { createContext, runInContext } from "vm";

const SOLUTIONS_DIR = "./solutions";

const files = readdirSync(SOLUTIONS_DIR).filter(f => f.endsWith(".json"));
console.log(`Validating ${files.length} solutions...\n`);

let valid = 0;
let invalid = 0;
let errors = [];

for (const file of files) {
  const data = JSON.parse(readFileSync(join(SOLUTIONS_DIR, file), "utf8"));

  if (data.error) {
    invalid++;
    errors.push({ file, reason: `API error: ${data.error}` });
    continue;
  }

  try {
    // Try to parse the code as JS
    const ctx = createContext({});
    runInContext(data.solution, ctx);

    // Check the function exists in context
    const funcName = data.signature.match(/function\s+(\w+)/)?.[1];
    if (funcName && typeof ctx[funcName] === "function") {
      valid++;
    } else {
      invalid++;
      errors.push({ file, reason: `Function ${funcName} not found in context after eval` });
    }
  } catch (e) {
    invalid++;
    errors.push({ file, reason: `Syntax/runtime error: ${e.message}` });
  }
}

console.log(`Valid:   ${valid}/${files.length}`);
console.log(`Invalid: ${invalid}/${files.length}`);

if (errors.length > 0) {
  console.log(`\nErrors:`);
  errors.forEach(e => console.log(`  ${e.file}: ${e.reason}`));
}
