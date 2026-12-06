// Downloads the GeoNames postal codes (CC BY 4.0, https://www.geonames.org/)
// and writes src/data/postalCodes/<country>.json: postal code -> places,
// the likeliest first. The customer form suggests the place from them.
//
//   node scripts/update-postal-codes.mjs

import { mkdirSync, writeFileSync } from "node:fs";
import { inflateRawSync } from "node:zlib";

const COUNTRIES = ["CH", "LI", "DE", "AT", "FR", "IT"];
const target = new URL("../src/data/postalCodes/", import.meta.url);

/** The one file `name` from a zip archive, without a zip library. */
function unzipEntry(zip, name) {
  // End of central directory: 22 bytes, at the end (GeoNames adds no comment).
  const end = zip.length - 22;
  if (zip.readUInt32LE(end) !== 0x06054b50) throw new Error("Not a zip file");
  let offset = zip.readUInt32LE(end + 16);
  for (let i = 0; i < zip.readUInt16LE(end + 10); i++) {
    const method = zip.readUInt16LE(offset + 10);
    const compressedSize = zip.readUInt32LE(offset + 20);
    const nameLength = zip.readUInt16LE(offset + 28);
    const extraLength = zip.readUInt16LE(offset + 30);
    const commentLength = zip.readUInt16LE(offset + 32);
    const localHeader = zip.readUInt32LE(offset + 42);
    if (zip.toString("utf8", offset + 46, offset + 46 + nameLength) === name) {
      const dataStart = localHeader + 30 + zip.readUInt16LE(localHeader + 26) + zip.readUInt16LE(localHeader + 28);
      const data = zip.subarray(dataStart, dataStart + compressedSize);
      return method === 0 ? data : inflateRawSync(data);
    }
    offset += 46 + nameLength + extraLength + commentLength;
  }
  throw new Error(`${name} missing in the archive`);
}

/** The name as it goes into an address, or null for entries that aren't places. */
function placeName(country, name) {
  // French CEDEX codes belong to companies and authorities, not places.
  if (country === "FR" && /\bcedex\b/i.test(name)) return null;
  // Vienna and Graz districts, e.g. "Graz,01.Bez.:Innere Stadt": the address says "Graz".
  if (country === "AT") name = name.split(",")[0];
  // Post office numbers, post office boxes and districts, e.g. "Aarau 1",
  // "Bern 60 UPD", "Zofingen PF" or "Lyon 01".
  return name.replace(/\s+(\d+|PF)(\s.*)?$/, "").trim() || null;
}

function convert(country, text) {
  /** @type {Map<string, { located: string[], unlocated: string[] }>} */
  const entries = new Map();
  for (const line of text.split("\n")) {
    const fields = line.split("\t");
    const [, code, rawName] = fields;
    const name = code && rawName && placeName(country, rawName);
    if (!name) continue;
    const entry = entries.get(code) ?? { located: [], unlocated: [] };
    // Without an accuracy GeoNames couldn't place the entry: mostly
    // companies and authorities with a code of their own.
    const names = fields[11]?.trim() ? entry.located : entry.unlocated;
    if (!names.includes(name)) names.push(name);
    entries.set(code, entry);
  }

  /** @type {Map<string, string[]>} */
  const byCode = new Map();
  for (const [code, { located, unlocated }] of entries) {
    // A Swiss code of a post office only ("Genève 20" is "Genève") still
    // names the place; a German one names a company, which no customer
    // lives at.
    const names = located.length > 0 ? located : country === "DE" ? [] : unlocated;
    if (names.length > 0) byCode.set(code, names);
  }

  // A town with many codes (Innsbruck) is the likelier answer than a village
  // sharing one of them (Amras), so it comes first.
  const codeCount = new Map();
  for (const names of byCode.values()) for (const name of names) codeCount.set(name, (codeCount.get(name) ?? 0) + 1);

  const result = {};
  for (const code of [...byCode.keys()].sort()) {
    const names = byCode.get(code);
    // Variants of a place in the same code, e.g. "Bern 60 UPD" or "Basel UBS"
    // (companies with their own code) or "Dresden Innere Altstadt".
    const places = names.filter((name) => !names.some((other) => name.startsWith(`${other} `)));
    result[code] = places.sort((a, b) => codeCount.get(b) - codeCount.get(a));
  }
  return result;
}

mkdirSync(target, { recursive: true });
for (const country of COUNTRIES) {
  const response = await fetch(`https://download.geonames.org/export/zip/${country}.zip`);
  if (!response.ok) throw new Error(`${country}: HTTP ${response.status}`);
  const zip = Buffer.from(await response.arrayBuffer());
  const places = convert(country, unzipEntry(zip, `${country}.txt`).toString("utf8"));
  writeFileSync(new URL(`${country}.json`, target), `${JSON.stringify(places)}\n`);
  console.log(`${country}: ${Object.keys(places).length} postal codes`);
}
