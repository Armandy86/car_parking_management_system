const NAME_TO_HEX = {
  red: "#ef4444",
  blue: "#3b82f6",
  black: "#1e293b",
  white: "#e2e8f0",
  silver: "#94a3b8",
  gray: "#6b7280",
  grey: "#6b7280",
  yellow: "#f59e0b",
  green: "#22c55e",
  brown: "#92400e",
  orange: "#f97316",
  purple: "#7c3aed",
  pink: "#ec4899",
  beige: "#d4a574",
  maroon: "#9f1239",
  navy: "#1e3a5f",
  gold: "#eab308",
  teal: "#14b8a6",
};

function normalizeHex(input) {
  if (!input || typeof input !== "string") return null;
  let h = input.trim();
  if (!/^#?[0-9A-Fa-f]{6}$/.test(h)) return null;
  if (!h.startsWith("#")) h = `#${h}`;
  return h.toLowerCase();
}

/**
 * Resolve paint for SVG/UI: prefer valid color_hex, else map color name, else fallback.
 */
function resolveVehicleColorHex(colorName, colorHex) {
  const hex = normalizeHex(colorHex);
  if (hex) return hex;
  const raw = (colorName || "").toLowerCase().trim();
  if (NAME_TO_HEX[raw]) return NAME_TO_HEX[raw];
  if (/^#[0-9a-f]{6}$/i.test(raw)) return raw.toLowerCase();
  return "#64748b";
}

function isLightBodyHex(hex) {
  if (!hex || !hex.startsWith("#")) return false;
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return lum > 0.72;
}

module.exports = { resolveVehicleColorHex, isLightBodyHex, normalizeHex, NAME_TO_HEX };
