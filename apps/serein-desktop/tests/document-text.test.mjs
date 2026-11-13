import test from "node:test";
import assert from "node:assert/strict";
import {countDocumentText} from "../.test-dist/shared/markdown.js";

test("body statistics exclude metadata and both fence styles, including nested fence examples", () => {
  for (const code of ["```txt\nhidden123\n```", "~~~txt\nhidden123\n~~~", "````txt\n```example\nhidden123\n```\n````", "> ~~~txt\n> hidden123\n> ~~~", "```txt\nhidden123"]) {
    const source="---\ntags: [private]\n---\n正文\n\n"+code;
    assert.equal(countDocumentText(source).characters,2,code);
  }
});
test("link destinations and titles are excluded while visible link text remains", () => {
  for (const source of ['[正文](https://example.invalid/very-long)', '[正文](https://example.invalid "long title")', '[正文][label]\n\n[label]: https://example.invalid', '![正文](image-name.png)', '正文 `hidden123`']) {
    assert.equal(countDocumentText(source).characters,2,source);
  }
  assert.equal(countDocumentText("正文 English 123").characters,12);
});
