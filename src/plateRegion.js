/**
 * Philippine LTO-style plate: first alphabetic letter of the plate series
 * often indicates the region where the vehicle was registered.
 * `LTO_PLATE_REGION_SEED` seeds the DB; live data is read from `lto_plate_regions`.
 */
const LTO_PLATE_REGION_SEED = {
  A: "Ilocos Region",
  B: "Cagayan Valley",
  C: "Central Luzon",
  D: "CALABARZON",
  E: "Bicol Region",
  F: "Western Visayas",
  G: "Central Visayas",
  H: "Eastern Visayas",
  I: "Zamboanga Peninsula",
  J: "Northern Mindanao",
  K: "Davao Region",
  L: "Soccsksargen",
  M: "BARMM (Bangsamoro)",
  N: "National Capital Region (NCR)",
  O: "Reserved — verify at LTO",
  P: "Cordillera Administrative Region (CAR)",
  Q: "MIMAROPA",
  R: "Western Visayas (alternate series)",
  S: "Central Visayas (alternate series)",
  T: "Eastern Visayas (alternate series)",
  U: "Northern Mindanao (alternate series)",
  V: "Davao Region (alternate series)",
  W: "Soccsksargen (alternate series)",
  X: "Zamboanga Peninsula (alternate series)",
  Y: "BARMM (alternate series)",
  Z: "Caraga Region",
};

/** @deprecated use LTO_PLATE_REGION_SEED */
const FIRST_LETTER_TO_REGION = LTO_PLATE_REGION_SEED;

/** Compact storage: ABC1234 (no spaces), uppercase */
function plateStorageFormat(raw) {
  return (raw || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
}

/** Display: ABC 1234 (space after first 3 characters, PH-style) */
function formatPlateDisplay(plate) {
  const u = plateStorageFormat(plate);
  if (!u.length) return "";
  if (u.length <= 3) return u;
  return `${u.slice(0, 3)} ${u.slice(3)}`;
}

function firstSignificantLetter(plate) {
  const compact = plateStorageFormat(plate);
  const m = compact.match(/[A-Z]/);
  return m ? m[0] : null;
}

/**
 * @param {string} plate
 * @param {Record<string, string>} [map]  letter → region label (from DB); defaults to seed
 */
function plateRegionLabel(plate, map = LTO_PLATE_REGION_SEED) {
  const letter = firstSignificantLetter(plate);
  if (!letter) return "Unknown region (invalid plate)";
  return map[letter] || `Region code "${letter}" — verify at LTO`;
}

function plateRegionCode(plate) {
  return firstSignificantLetter(plate) || "—";
}

module.exports = {
  formatPlateDisplay,
  plateStorageFormat,
  plateRegionLabel,
  plateRegionCode,
  LTO_PLATE_REGION_SEED,
  FIRST_LETTER_TO_REGION,
};
