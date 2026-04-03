const { LTO_PLATE_REGION_SEED } = require("./plateRegion");

/**
 * Load letter → region label from the database each time (no app UI to edit;
 * change rows in MySQL/Navicat/etc. and the next page load picks them up).
 */
async function getLtoPlateRegionMap(db) {
  const rows = await db.all(
    "SELECT letter, region_name FROM lto_plate_regions ORDER BY sort_order ASC, letter ASC"
  );
  if (!rows || rows.length === 0) {
    return { ...LTO_PLATE_REGION_SEED };
  }
  const map = {};
  for (const r of rows) {
    const L = String(r.letter || "").toUpperCase().slice(0, 1);
    if (L) map[L] = r.region_name;
  }
  return map;
}

module.exports = { getLtoPlateRegionMap };
