import { pathToFileURL } from "node:url";
const { canonicalize, parseStrictJson } = await import(pathToFileURL(process.env.P01_JCS).href);
let input = "";
for await (const chunk of process.stdin) input += chunk;
const texts = JSON.parse(input);
const results = texts.map((text) => {
  try {
    return { ok: true, canonical: canonicalize(parseStrictJson(text)) };
  } catch (error) {
    return { ok: false, error: `${error.name}: ${error.message}` };
  }
});
process.stdout.write(JSON.stringify(results));
