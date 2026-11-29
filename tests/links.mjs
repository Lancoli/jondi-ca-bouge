#!/usr/bin/env node
// Checks that all internal links in HTML and CSS files point to existing files.
// Run with: node tests/links.mjs
// Exit code 1 if broken links are found.

import { readFileSync, existsSync, statSync } from "node:fs";
import { join, dirname, resolve, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { globSync } from "node:fs";

const ICI = dirname(fileURLToPath(import.meta.url));
const ROOT = join(ICI, "..");
const PUBLIC = join(ROOT, "public");

const failures = [];
const checked = new Set();

// Extract links from HTML: href, src, data attributes
function extractHtmlLinks(content, file) {
  const links = [];
  // href and src attributes
  const attrMatches = content.matchAll(/(?:href|src)=["']([^"']+)["']/g);
  for (const m of attrMatches) {
    if (!m[1].startsWith("http") && !m[1].startsWith("//") && !m[1].startsWith("#") && !m[1].startsWith("data:")) {
      links.push(m[1]);
    }
  }
  return links;
}

// Extract links from CSS: url()
function extractCssLinks(content, file) {
  const links = [];
  const urlMatches = content.matchAll(/url\(["']?([^)"']+)["']?\)/g);
  for (const m of urlMatches) {
    if (!m[1].startsWith("http") && !m[1].startsWith("//") && !m[1].startsWith("data:")) {
      links.push(m[1]);
    }
  }
  return links;
}

// Check if a file exists
function checkLink(link, fromFile) {
  const key = `${fromFile}→${link}`;
  if (checked.has(key)) return;
  checked.add(key);

  // Remove query and hash
  const cleanLink = link.split("?")[0].split("#")[0];
  if (!cleanLink) return; // just a hash or query

  const fromDir = dirname(fromFile);
  // a root-relative link ("/favicon.svg") points into public/, where the server serves from
  const target = cleanLink.startsWith("/") ? join(PUBLIC, cleanLink) : resolve(fromDir, cleanLink);

  if (!existsSync(target)) {
    failures.push(`${relative(ROOT, fromFile)} → ${link} (not found: ${relative(ROOT, target)})`);
    return;
  }

  // If it's a directory, check for index.html
  if (statSync(target).isDirectory()) {
    const index = join(target, "index.html");
    if (!existsSync(index)) {
      failures.push(`${relative(ROOT, fromFile)} → ${link} (directory without index.html)`);
    }
  }
}

// Find all HTML and CSS files in public/
const htmlFiles = globSync("**/*.html", { cwd: PUBLIC, absolute: false }).map((f) => join(PUBLIC, f));
const cssFiles = globSync("**/*.css", { cwd: PUBLIC, absolute: false }).map((f) => join(PUBLIC, f));

// Check HTML files
for (const file of htmlFiles) {
  const content = readFileSync(file, "utf-8");
  const links = extractHtmlLinks(content, file);
  for (const link of links) {
    checkLink(link, file);
  }
}

// Check CSS files
for (const file of cssFiles) {
  const content = readFileSync(file, "utf-8");
  const links = extractCssLinks(content, file);
  for (const link of links) {
    checkLink(link, file);
  }
}

if (failures.length) {
  console.log("✗ Broken links found:");
  for (const f of failures) console.log("  " + f);
  console.log(`\n✗ ${failures.length} broken link(s)`);
  process.exit(1);
} else {
  console.log(`✓ ${checked.size} links checked, all valid`);
  process.exit(0);
}
