import assert from "node:assert/strict";
import { access, readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const [html, css, app] = await Promise.all([
  readFile(resolve(projectRoot, "index.html"), "utf8"),
  readFile(resolve(projectRoot, "src/styles.css"), "utf8"),
  readFile(resolve(projectRoot, "src/app.js"), "utf8"),
]);

test("entrypoint references only existing local assets", async () => {
  const references = [...html.matchAll(/(?:href|src)="(\.\/[^"#]+)"/g)].map((match) => match[1]);
  assert.ok(references.length >= 2);
  await Promise.all(references.map((reference) => access(resolve(projectRoot, reference))));
});

test("runtime has no external network dependency", () => {
  for (const [name, source] of [
    ["index.html", html],
    ["styles.css", css],
    ["app.js", app],
  ]) {
    const withoutInlineData = source
      .replaceAll(/url\("data:[^"]*"\)/g, "")
      .replaceAll("http://www.w3.org/2000/svg", "");
    assert.doesNotMatch(
      withoutInlineData,
      /https?:\/\//,
      `${name} unexpectedly references the network`,
    );
  }
});

test("page exposes one main heading and the required semantic landmarks", () => {
  assert.equal((html.match(/<h1\b/g) ?? []).length, 1);
  assert.match(html, /<nav\b[^>]*aria-label="Primary navigation"/);
  assert.match(html, /<main\b/);
  assert.match(html, /<section\b[^>]*id="instrument"/);
  assert.match(html, /<footer\b/);
  assert.match(html, /class="skip-link"/);
});

test("static form controls are explicitly labeled", () => {
  const controlIds = [...html.matchAll(/<(?:input|textarea)\b[^>]*id="([^"]+)"/g)].map(
    (match) => match[1],
  );
  assert.ok(controlIds.length >= 5);
  controlIds.forEach((id) => {
    assert.match(html, new RegExp(`<label\\b[^>]*for="${id}"`), `missing label for ${id}`);
  });
});

test("desktop bento occupies all twenty-four grid cells", () => {
  assert.match(css, /grid-template-columns:\s*repeat\(12,/);
  assert.match(css, /grid-template-rows:\s*repeat\(2,/);
  assert.match(css, /grid-auto-flow:\s*dense/);
  assert.match(css, /\.composer-panel\s*\{[^}]*grid-column:\s*span 5;[^}]*grid-row:\s*span 2;/s);
  assert.match(css, /\.frontier-panel,[\s\S]*?\.decision-panel\s*\{[^}]*grid-column:\s*span 7;/);
});

test("responsive and reduced-motion paths are present", () => {
  assert.match(css, /@media \(max-width: 580px\)/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)/);
  assert.match(app, /const compact = window\.innerWidth <= 580/);
  assert.match(app, /matchMedia\("\(prefers-reduced-motion: reduce\)"\)/);
});

test("local reset uses an inspectable dialog rather than a blocking browser prompt", () => {
  assert.match(html, /<dialog\b[^>]*id="reset-dialog"/);
  assert.match(app, /showModal\(\)/);
  assert.doesNotMatch(app, /window\.confirm/);
});
