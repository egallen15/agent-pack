import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { colors, heads, inks, items, lookOf, tail } from "../src/index.ts";

test("every id keeps its character", () => {
  const looks = JSON.parse(readFileSync(new URL("looks.json", import.meta.url), "utf8")) as Record<string, unknown>;
  for (const [id, look] of Object.entries(looks)) assert.deepEqual(lookOf(id), look, id);
});

test("grids are whole and only use known letters", () => {
  const check = (name: string, rows: string[], width: number, height: number, letters: string) => {
    assert.equal(rows.length, height, name);
    for (const row of rows) {
      assert.equal(row.length, width, `${name}: ${row}`);
      for (const ch of row) assert.ok(letters.includes(ch), `${name}: unknown letter ${ch}`);
    }
  };
  const known = `.${Object.keys(inks).join("")}`;
  for (const [name, rows] of Object.entries(heads)) check(name, rows, 16, 16, `${known}ab`);
  for (const [name, rows] of Object.entries(items)) check(name, rows, 8, 8, known);
  check("tail", tail, 5, 5, known);
});

test("the web app's stylesheet uses the same colours", () => {
  const css = readFileSync(new URL("../../../apps/web/src/styles.css", import.meta.url), "utf8");
  for (const [name, value] of Object.entries(colors)) assert.ok(css.includes(`--${name}: ${value};`), `--${name} should be ${value}`);
});
