import assert from "node:assert/strict";
import test from "node:test";
import { loadSchemaDirectory } from "../src/schema/validator.js";

test("query creation requires nonempty text and rejects unknown fields", () => {
  const schemas = loadSchemaDirectory("schemas");
  const id = "https://aqc.local/schemas/query-create-request.schema.json";
  assert.deepEqual(schemas.validate(id, { text: "Compare α and β" }), []);
  for (const input of [{}, { text: "" }, { text: 3 }, { text: "x", extra: true }]) {
    assert.ok(schemas.validate(id, input).length > 0);
  }
});
