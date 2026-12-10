#!/usr/bin/env node
// Builds src-tauri/src/adblock_domains.txt from an unpacked uBlock Origin Lite build.
// The list feeds the in-frame ad filter used on platforms without browser
// extensions (macOS, Linux, Android) and as a second layer on Windows.
//
// Usage: node scripts/build-adblock-domains.mjs <path-to-unpacked-uBOL>
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RULESETS = ['ublock-filters', 'easylist', 'rus-0', 'rus-1'];
const here = path.dirname(fileURLToPath(import.meta.url));
const ubolDir = process.argv[2] || path.join(here, '..', 'src-tauri', 'webview-extensions', 'ubol');
const outFile = path.join(here, '..', 'src-tauri', 'src', 'adblock_domains.txt');

const domains = new Set();
for (const id of RULESETS) {
  const file = path.join(ubolDir, `${id}.json`);
  const rules = JSON.parse(fs.readFileSync(file, 'utf8'));
  for (const rule of rules) {
    if (rule.action?.type !== 'block') continue;
    const cond = rule.condition || {};
    const keys = Object.keys(cond).filter((k) => k !== 'resourceTypes' && k !== 'domainType');
    if (keys.length !== 1) continue; // only unconditional, whole-domain rules
    if (keys[0] === 'requestDomains') {
      for (const d of cond.requestDomains) domains.add(d.toLowerCase());
    } else if (keys[0] === 'urlFilter') {
      const m = /^\|\|([a-z0-9.-]+)\^$/i.exec(cond.urlFilter);
      if (m) domains.add(m[1].toLowerCase());
    }
  }
}

const sorted = [...domains].filter((d) => /^[a-z0-9.-]+\.[a-z0-9-]+$/.test(d)).sort();
fs.writeFileSync(outFile, sorted.join('\n') + '\n');
console.log(`Wrote ${sorted.length} domains to ${path.relative(process.cwd(), outFile)}`);
