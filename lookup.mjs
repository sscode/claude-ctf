// Quick lookup: given a function signature or name, print the solution
// Usage: node lookup.mjs calculateScore
//        node lookup.mjs "function calculateScore"

import { readdirSync, readFileSync } from "fs";
import { join } from "path";

const SOLUTIONS_DIR = "./solutions";
const query = process.argv[2]?.toLowerCase();

if (!query) {
  console.log("Usage: node lookup.mjs <functionName or partial signature>");
  process.exit(1);
}

const files = readdirSync(SOLUTIONS_DIR).filter(f => f.endsWith(".json"));

for (const file of files) {
  const name = file.replace(".json", "").toLowerCase();
  if (name.includes(query) || query.includes(name)) {
    const data = JSON.parse(readFileSync(join(SOLUTIONS_DIR, file), "utf8"));
    console.log(`// ${data.title} (${data.difficulty}) - ${data.model || "unknown"}`);
    console.log(data.solution);
    process.exit(0);
  }
}

console.log(`No solution found matching "${query}"`);
