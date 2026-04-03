require("dotenv").config();
const express = require("express");
const path = require("path");
const session = require("express-session");
const { initializeDatabase } = require("./db");
const {
  formatPlateDisplay,
  plateStorageFormat,
  plateRegionLabel,
  LTO_PLATE_REGION_SEED
} = require("./plateRegion");
const { getLtoPlateRegionMap } = require("./ltoPlateRegions");
const { resolveVehicleColorHex, isLightBodyHex } = require("./colorResolve");
const { defaultDimensionsForSlotType } = require("./slotDefaults");

/** Coerce MySQL COUNT/SUM (may be string or bigint) for safe EJS output */
function normalizeDashboardStats(row) {
  const z = (v) => {
    if (v == null || v === "") return 0;
    if (typeof v === "bigint") return Number(v);
    const n = Number(v);
    return Number.isFinite(n) ? n : 0;
  };
  if (!row) {
    return {
      owners_count: 0,
      vehicles_count: 0,
      slots_count: 0,
      currently_parked: 0,
      total_revenue: 0,
      available_bays: null
    };
  }
  const rev = row.total_revenue != null ? Number(row.total_revenue) : 0;
  return {
    owners_count: z(row.owners_count),
    vehicles_count: z(row.vehicles_count),
    slots_count: z(row.slots_count),
    currently_parked: z(row.currently_parked),
    total_revenue: Number.isFinite(rev) ? rev : 0,
    available_bays: row.available_bays != null ? z(row.available_bays) : null
  };
}

function parseVehiclePayload(body) {
  const plate = plateStorageFormat(body.plate_number || "");
  const powertrain = ["electric", "gasoline", "diesel", "hybrid"].includes(
    String(body.powertrain || "").toLowerCase()
  )
    ? String(body.powertrain).toLowerCase()
    : "gasoline";
  let year_model = null;
  if (body.year_model !== undefined && body.year_model !== "") {
    const y = parseInt(body.year_model, 10);
    if (!Number.isNaN(y) && y >= 1900 && y <= 2099) year_model = y;
  }
  const vehicle_model = (body.vehicle_model || "").trim() || null;
  const brand = (body.brand || "").trim() || null;
  const color = (body.color || "").trim() || "Unknown";
  const color_hex = resolveVehicleColorHex(color, body.color_hex);
  return { plate, powertrain, year_model, vehicle_model, brand, color, color_hex };
}

const app = express();
const PORT = process.env.PORT || 3000;

app.set("view engine", "ejs");
app.set("views", path.join(__dirname, "..", "views"));

app.use(express.urlencoded({ extended: true }));
app.use(express.static(path.join(__dirname, "..", "public")));

app.use(
  session({
    secret: process.env.SESSION_SECRET || "parking-management-secret",
    resave: false,
    saveUninitialized: false,
    cookie: {
      httpOnly: true,
      maxAge: 1000 * 60 * 60 * 8
    }
  })
);

app.use((req, res, next) => {
  res.locals.currentUser = req.session.user || null;
  res.locals.flash = req.session.flash || null;
  res.locals.currentPath = req.path;
  res.locals.formatPlate = formatPlateDisplay;
  res.locals.carPaint = (name, hex) => {
    const body = resolveVehicleColorHex(name, hex);
    return { body, windowLight: isLightBodyHex(body) };
  };
  delete req.session.flash;
  next();
});

/* LTO region labels from DB (cached); guests use built-in seed only */
app.use((req, res, next) => {
  res.locals.plateRegionMap = LTO_PLATE_REGION_SEED;
  res.locals.plateRegion = (plate) => plateRegionLabel(plate, LTO_PLATE_REGION_SEED);
  if (!req.session || !req.session.user) return next();
  void (async () => {
    try {
      const db = await initializeDatabase();
      const map = await getLtoPlateRegionMap(db);
      res.locals.plateRegionMap = map;
      res.locals.plateRegion = (plate) => plateRegionLabel(plate, map);
      next();
    } catch (err) {
      next(err);
    }
  })();
});

function requireAuth(req, res, next) {
  if (!req.session.user) {
    return res.redirect("/login");
  }
  return next();
}

function requireAdmin(req, res, next) {
  if (!req.session.user || req.session.user.role !== "admin") {
    req.session.flash = { type: "error", message: "Admin access required." };
    return res.redirect("/dashboard");
  }
  return next();
}

app.get("/", (req, res) => {
  if (req.session.user) return res.redirect("/dashboard");
  return res.redirect("/login");
});

app.get("/login", (req, res) => res.render("login", { title: "Login" }));

app.post("/login", async (req, res) => {
  const db = await initializeDatabase();
  const { email_address, password } = req.body;
  const bcrypt = require("bcryptjs");

  const user = await db.get("SELECT * FROM users WHERE email_address = ?", [email_address]);
  if (!user) {
    req.session.flash = { type: "error", message: "Invalid email or password." };
    return res.redirect("/login");
  }

  const valid = await bcrypt.compare(password, user.password_hash);
  if (!valid) {
    req.session.flash = { type: "error", message: "Invalid email or password." };
    return res.redirect("/login");
  }

  req.session.user = {
    user_id: user.user_id,
    name: `${user.first_name} ${user.last_name}`,
    email: user.email_address,
    role: user.role
  };
  req.session.flash = { type: "success", message: "Welcome back." };
  return res.redirect("/dashboard");
});

app.post("/logout", (req, res) => {
  req.session.destroy(() => {
    res.redirect("/login");
  });
});

app.get("/dashboard", requireAuth, async (req, res, next) => {
  try {
    const db = await initializeDatabase();
    const filterLocIdRaw = req.query.location_id ? Number(req.query.location_id) : null;
    let filterLocId = filterLocIdRaw && !Number.isNaN(filterLocIdRaw) ? filterLocIdRaw : null;
    const locations = await db.all(
      "SELECT location_id, name, short_code, city, region_ph FROM locations WHERE is_archived = 0 ORDER BY name ASC"
    );
    /* No "all locations" mode: require a site — default to the first active location */
    if (locations.length > 0) {
      const idOk =
        filterLocId != null &&
        locations.some((l) => Number(l.location_id) === Number(filterLocId));
      if (!idOk) {
        const firstId = locations[0].location_id;
        return res.redirect(`/dashboard?location_id=${encodeURIComponent(String(firstId))}`);
      }
    }
    const selectedLocation =
      filterLocId && locations.find((l) => Number(l.location_id) === Number(filterLocId))
        ? locations.find((l) => Number(l.location_id) === Number(filterLocId))
        : null;

    let stats;
    if (filterLocId && selectedLocation) {
      const lid = filterLocId;
      stats = await db.get(
        `
      SELECT
        (SELECT COUNT(DISTINCT v.owner_id) FROM parking_records pr
          INNER JOIN parking_slots ps ON pr.slot_id = ps.slot_id
          INNER JOIN vehicles v ON pr.vehicle_id = v.vehicle_id
          WHERE pr.status = 'parked' AND ps.location_id = ? AND ps.is_archived = 0) AS owners_count,
        (SELECT COUNT(*) FROM parking_records pr
          INNER JOIN parking_slots ps ON pr.slot_id = ps.slot_id
          WHERE pr.status = 'parked' AND ps.location_id = ? AND ps.is_archived = 0) AS vehicles_count,
        (SELECT COUNT(*) FROM parking_slots WHERE location_id = ? AND is_archived = 0) AS slots_count,
        (SELECT COUNT(*) FROM parking_records pr
          INNER JOIN parking_slots ps ON pr.slot_id = ps.slot_id
          WHERE pr.status = 'parked' AND ps.location_id = ? AND ps.is_archived = 0) AS currently_parked,
        (SELECT IFNULL(SUM(pr.total_fee), 0) FROM parking_records pr
          INNER JOIN parking_slots ps ON pr.slot_id = ps.slot_id
          WHERE pr.status = 'completed' AND ps.location_id = ?) AS total_revenue,
        (SELECT COUNT(*) FROM parking_slots WHERE location_id = ? AND is_archived = 0 AND slot_status = 'available') AS available_bays
    `,
        [lid, lid, lid, lid, lid, lid]
      );
    } else {
      stats = await db.get(`
      SELECT
        (SELECT COUNT(*) FROM owners WHERE is_archived = 0) AS owners_count,
        (SELECT COUNT(*) FROM vehicles WHERE is_archived = 0) AS vehicles_count,
        (SELECT COUNT(*) FROM parking_slots WHERE is_archived = 0) AS slots_count,
        (SELECT COUNT(*) FROM parking_records WHERE status = 'parked') AS currently_parked,
        (SELECT IFNULL(SUM(total_fee), 0) FROM parking_records WHERE status = 'completed') AS total_revenue,
        NULL AS available_bays
    `);
    }
    stats = normalizeDashboardStats(stats);

    const recentParams = [];
    let recentWhere =
      "WHERE ps.is_archived = 0 AND EXISTS (SELECT 1 FROM locations loc WHERE loc.location_id = ps.location_id AND loc.is_archived = 0)";
    if (filterLocId && selectedLocation) {
      recentWhere += " AND ps.location_id = ?";
      recentParams.push(filterLocId);
    }
    const recentRecords = await db.all(
      `
    SELECT
      pr.record_id,
      v.plate_number,
      ps.slot_number,
      pr.entry_time,
      pr.exit_time,
      pr.total_fee,
      pr.status
    FROM parking_records pr
    INNER JOIN vehicles v ON pr.vehicle_id = v.vehicle_id
    INNER JOIN parking_slots ps ON pr.slot_id = ps.slot_id
    ${recentWhere}
    ORDER BY pr.record_id DESC
    LIMIT 8
  `,
      recentParams
    );

  const mapParams = [];
  let mapWhere = "WHERE ps.is_archived = 0 AND l.is_archived = 0";
  if (selectedLocation) {
    mapWhere += " AND ps.location_id = ?";
    mapParams.push(filterLocId);
  }
  const mapSlots = await db.all(
    `
    SELECT
      ps.slot_id,
      ps.slot_number,
      ps.slot_type,
      ps.slot_status,
      ps.location_id,
      l.name AS location_name,
      l.region_ph AS location_region,
      pr.record_id,
      pr.entry_time,
      v.vehicle_id,
      v.plate_number,
      v.vehicle_type,
      v.brand,
      v.vehicle_model,
      v.year_model,
      v.powertrain,
      v.color,
      v.color_hex,
      CONCAT(o.first_name, ' ', o.last_name) AS owner_name
    FROM parking_slots ps
    INNER JOIN locations l ON ps.location_id = l.location_id
    LEFT JOIN parking_records pr
      ON ps.slot_id = pr.slot_id AND pr.status = 'parked'
    LEFT JOIN vehicles v ON pr.vehicle_id = v.vehicle_id
    LEFT JOIN owners o ON v.owner_id = o.owner_id
    ${mapWhere}
    ORDER BY ps.slot_number ASC
  `,
    mapParams
  );

  const availableVehicles = await db.all(`
    SELECT
      v.vehicle_id,
      v.plate_number,
      v.vehicle_type,
      v.brand,
      v.vehicle_model,
      v.powertrain,
      CONCAT(o.first_name, ' ', o.last_name) AS owner_name
    FROM vehicles v
    INNER JOIN owners o ON v.owner_id = o.owner_id
    WHERE v.is_archived = 0
      AND v.vehicle_id NOT IN (
        SELECT vehicle_id FROM parking_records WHERE status = 'parked'
      )
    ORDER BY v.plate_number ASC
  `);

  const filledCount = mapSlots.filter((s) => !!s.record_id).length;
  const emptyCount = mapSlots.filter((s) => !s.record_id && s.slot_status === "available").length;
  const maintenanceCount = mapSlots.filter((s) => s.slot_status === "maintenance").length;

    const dashboardBack =
      selectedLocation != null ? `/dashboard?location_id=${encodeURIComponent(String(filterLocId))}` : "/dashboard";

    return res.render("dashboard", {
      title: "Dashboard",
      stats,
      recentRecords,
      mapSlots,
      availableVehicles,
      filledCount,
      emptyCount,
      maintenanceCount,
      locations,
      filterLocId: selectedLocation ? filterLocId : null,
      selectedLocationName: selectedLocation ? selectedLocation.name : null,
      locationScope: !!selectedLocation,
      dashboardBack
    });
  } catch (err) {
    return next(err);
  }
});

app.get("/parking-spaces", requireAuth, async (req, res) => {
  const db = await initializeDatabase();

  const slots = await db.all(`
    SELECT
      ps.slot_id,
      ps.slot_number,
      ps.slot_type,
      ps.slot_status,
      pr.record_id,
      pr.entry_time,
      v.vehicle_id,
      v.plate_number,
      v.color,
      v.color_hex,
      CONCAT(o.first_name, ' ', o.last_name) AS owner_name
    FROM parking_slots ps
    INNER JOIN locations loc ON ps.location_id = loc.location_id
    LEFT JOIN parking_records pr
      ON ps.slot_id = pr.slot_id
      AND pr.status = 'parked'
    LEFT JOIN vehicles v ON pr.vehicle_id = v.vehicle_id
    LEFT JOIN owners o ON v.owner_id = o.owner_id
    WHERE ps.is_archived = 0 AND loc.is_archived = 0
    ORDER BY ps.slot_number ASC
  `);

  const filledCount = slots.filter((slot) => slot.record_id).length;
  const emptyCount = slots.filter((slot) => !slot.record_id && slot.slot_status === "available").length;
  const maintenanceCount = slots.filter((slot) => slot.slot_status === "maintenance").length;

  return res.render("parking-spaces", {
    title: "Parking Spaces",
    slots,
    filledCount,
    emptyCount,
    maintenanceCount
  });
});

app.get("/owners", requireAuth, async (req, res) => {
  const db = await initializeDatabase();
  const owners  = await db.all("SELECT * FROM owners WHERE is_archived = 0 ORDER BY owner_id DESC");
  const archived = await db.all("SELECT * FROM owners WHERE is_archived = 1 ORDER BY owner_id DESC");
  return res.render("owners", { title: "Owners", owners, archived });
});

app.post("/owners", requireAuth, async (req, res) => {
  const db = await initializeDatabase();
  const { first_name, middle_name, last_name, contact_number, email_address, address } = req.body;
  await db.run(
    `INSERT INTO owners (first_name, middle_name, last_name, contact_number, email_address, address)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [first_name, middle_name || null, last_name, contact_number, email_address || null, address]
  );
  req.session.flash = { type: "success", message: "Owner added successfully." };
  return res.redirect("/owners");
});

app.post("/owners/:id/archive", requireAuth, async (req, res) => {
  const db = await initializeDatabase();
  const hasVehicles = await db.get(
    "SELECT vehicle_id FROM vehicles WHERE owner_id = ? AND is_archived = 0 LIMIT 1",
    [req.params.id]
  );
  if (hasVehicles) {
    req.session.flash = { type: "error", message: "Cannot archive owner with active vehicles. Archive their vehicles first." };
    return res.redirect("/owners");
  }
  await db.run("UPDATE owners SET is_archived = 1 WHERE owner_id = ?", [req.params.id]);
  req.session.flash = { type: "success", message: "Owner archived successfully." };
  return res.redirect("/owners");
});

app.post("/owners/:id/restore", requireAuth, async (req, res) => {
  const db = await initializeDatabase();
  await db.run("UPDATE owners SET is_archived = 0 WHERE owner_id = ?", [req.params.id]);
  req.session.flash = { type: "success", message: "Owner restored." };
  return res.redirect("/owners");
});

app.get("/locations", requireAuth, async (req, res) => {
  const db = await initializeDatabase();
  const locations = await db.all(
    "SELECT * FROM locations WHERE is_archived = 0 ORDER BY name ASC"
  );
  const archived = await db.all(
    "SELECT * FROM locations WHERE is_archived = 1 ORDER BY name ASC"
  );
  return res.render("locations", { title: "Parking Locations", locations, archived });
});

app.post("/locations", requireAuth, async (req, res) => {
  const db = await initializeDatabase();
  const { name, short_code, address_line, city, province, region_ph } = req.body;
  await db.run(
    `INSERT INTO locations (name, short_code, address_line, city, province, region_ph)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [
      name.trim(),
      short_code?.trim() || null,
      address_line?.trim() || null,
      city?.trim() || null,
      province?.trim() || null,
      region_ph?.trim() || null
    ]
  );
  req.session.flash = { type: "success", message: "Location added." };
  return res.redirect("/locations");
});

app.post("/locations/:id/archive", requireAuth, async (req, res) => {
  const db = await initializeDatabase();
  const busy = await db.get(
    `SELECT slot_id FROM parking_slots WHERE location_id = ? AND is_archived = 0 LIMIT 1`,
    [req.params.id]
  );
  if (busy) {
    req.session.flash = {
      type: "error",
      message: "Cannot archive a location that still has parking slots. Archive or reassign slots first."
    };
    return res.redirect("/locations");
  }
  await db.run("UPDATE locations SET is_archived = 1 WHERE location_id = ?", [req.params.id]);
  req.session.flash = { type: "success", message: "Location archived." };
  return res.redirect("/locations");
});

app.post("/locations/:id/restore", requireAuth, async (req, res) => {
  const db = await initializeDatabase();
  await db.run("UPDATE locations SET is_archived = 0 WHERE location_id = ?", [req.params.id]);
  req.session.flash = { type: "success", message: "Location restored." };
  return res.redirect("/locations");
});

app.get("/vehicles", requireAuth, async (req, res) => {
  const db = await initializeDatabase();
  const vehicles = await db.all(`
    SELECT v.*, CONCAT(o.first_name, ' ', o.last_name) AS owner_name
    FROM vehicles v
    INNER JOIN owners o ON v.owner_id = o.owner_id
    WHERE v.is_archived = 0
    ORDER BY v.vehicle_id DESC
  `);
  const archived = await db.all(`
    SELECT v.*, CONCAT(o.first_name, ' ', o.last_name) AS owner_name
    FROM vehicles v
    INNER JOIN owners o ON v.owner_id = o.owner_id
    WHERE v.is_archived = 1
    ORDER BY v.vehicle_id DESC
  `);
  const owners = await db.all("SELECT owner_id, first_name, last_name FROM owners WHERE is_archived = 0 ORDER BY last_name ASC");
  return res.render("vehicles", {
    title: "Vehicles",
    vehicles,
    archived,
    owners
  });
});

app.post("/vehicles", requireAuth, async (req, res) => {
  const db = await initializeDatabase();
  const { owner_id, vehicle_type } = req.body;
  const v = parseVehiclePayload(req.body);
  if (!v.plate) {
    req.session.flash = { type: "error", message: "Plate number is required." };
    return res.redirect("/vehicles");
  }
  await db.run(
    `INSERT INTO vehicles (owner_id, plate_number, vehicle_type, brand, vehicle_model, year_model, powertrain, color, color_hex)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      owner_id,
      v.plate,
      vehicle_type,
      v.brand,
      v.vehicle_model,
      v.year_model,
      v.powertrain,
      v.color,
      v.color_hex
    ]
  );
  req.session.flash = { type: "success", message: "Vehicle added successfully." };
  return res.redirect("/vehicles");
});

app.post("/vehicles/:id/edit", requireAuth, async (req, res) => {
  const db = await initializeDatabase();
  const { owner_id, vehicle_type } = req.body;
  const v = parseVehiclePayload(req.body);
  if (!v.plate) {
    req.session.flash = { type: "error", message: "Plate number is required." };
    return res.redirect("/vehicles");
  }
  await db.run(
    `UPDATE vehicles SET owner_id=?, plate_number=?, vehicle_type=?, brand=?, vehicle_model=?, year_model=?, powertrain=?, color=?, color_hex=?
     WHERE vehicle_id=?`,
    [
      owner_id,
      v.plate,
      vehicle_type,
      v.brand,
      v.vehicle_model,
      v.year_model,
      v.powertrain,
      v.color,
      v.color_hex,
      req.params.id
    ]
  );
  req.session.flash = { type: "success", message: "Vehicle updated successfully." };
  return res.redirect("/vehicles");
});

app.post("/vehicles/:id/archive", requireAuth, async (req, res) => {
  const db = await initializeDatabase();
  const isParked = await db.get(
    "SELECT record_id FROM parking_records WHERE vehicle_id = ? AND status = 'parked' LIMIT 1",
    [req.params.id]
  );
  if (isParked) {
    req.session.flash = { type: "error", message: "Cannot archive a vehicle that is currently parked. Check it out first." };
    return res.redirect("/vehicles");
  }
  await db.run("UPDATE vehicles SET is_archived = 1 WHERE vehicle_id = ?", [req.params.id]);
  req.session.flash = { type: "success", message: "Vehicle archived successfully." };
  return res.redirect("/vehicles");
});

app.post("/vehicles/:id/restore", requireAuth, async (req, res) => {
  const db = await initializeDatabase();
  await db.run("UPDATE vehicles SET is_archived = 0 WHERE vehicle_id = ?", [req.params.id]);
  req.session.flash = { type: "success", message: "Vehicle restored." };
  return res.redirect("/vehicles");
});

app.get("/slots", requireAuth, async (req, res) => {
  const db = await initializeDatabase();
  const slots = await db.all(`
    SELECT ps.*, l.name AS location_name, l.short_code AS location_code
    FROM parking_slots ps
    INNER JOIN locations l ON ps.location_id = l.location_id
    WHERE ps.is_archived = 0
    ORDER BY ps.slot_number ASC
  `);
  const archived = await db.all(`
    SELECT ps.*, l.name AS location_name
    FROM parking_slots ps
    INNER JOIN locations l ON ps.location_id = l.location_id
    WHERE ps.is_archived = 1
    ORDER BY ps.slot_number ASC
  `);
  const locations = await db.all(
    "SELECT location_id, name, short_code FROM locations WHERE is_archived = 0 ORDER BY name ASC"
  );
  return res.render("slots", { title: "Parking Slots", slots, archived, locations });
});

app.post("/slots", requireAuth, async (req, res) => {
  const db = await initializeDatabase();
  const { slot_number, slot_type, slot_status, location_id } = req.body;
  const locId = location_id ? Number(location_id) : 1;
  const dims = defaultDimensionsForSlotType(slot_type);
  let len = dims.length_m;
  let wid = dims.width_m;
  if (Number.isNaN(len) || len <= 0) len = defaultDimensionsForSlotType("car").length_m;
  if (Number.isNaN(wid) || wid <= 0) wid = defaultDimensionsForSlotType("car").width_m;
  const num = String(slot_number || "")
    .toUpperCase()
    .replace(/\s+/g, "");
  if (!num) {
    req.session.flash = { type: "error", message: "Slot number is required." };
    return res.redirect("/slots");
  }
  try {
    await db.run(
      `INSERT INTO parking_slots (location_id, slot_number, slot_type, slot_status, slot_length_m, slot_width_m)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [locId, num, slot_type, slot_status, len, wid]
    );
    req.session.flash = { type: "success", message: "Parking slot added." };
  } catch (err) {
    const dup = err && (err.code === "ER_DUP_ENTRY" || err.errno === 1062);
    req.session.flash = {
      type: "error",
      message: dup
        ? `Slot "${num}" already exists at this location. Choose another number or a different location.`
        : "Could not save the parking slot.",
    };
  }
  return res.redirect("/slots");
});

app.post("/slots/:id/archive", requireAuth, async (req, res) => {
  const db = await initializeDatabase();
  const slot = await db.get("SELECT slot_status FROM parking_slots WHERE slot_id = ?", [req.params.id]);
  if (slot && slot.slot_status === "occupied") {
    req.session.flash = { type: "error", message: "Cannot archive an occupied slot. Check out the vehicle first." };
    return res.redirect("/slots");
  }
  await db.run("UPDATE parking_slots SET is_archived = 1 WHERE slot_id = ?", [req.params.id]);
  req.session.flash = { type: "success", message: "Parking slot archived." };
  return res.redirect("/slots");
});

app.post("/slots/:id/restore", requireAuth, async (req, res) => {
  const db = await initializeDatabase();
  await db.run("UPDATE parking_slots SET is_archived = 0 WHERE slot_id = ?", [req.params.id]);
  req.session.flash = { type: "success", message: "Parking slot restored." };
  return res.redirect("/slots");
});

app.get("/rates", requireAuth, async (req, res) => {
  const db = await initializeDatabase();
  const rates = await db.all("SELECT * FROM parking_rates ORDER BY vehicle_type ASC");
  return res.render("rates", { title: "Parking Rates", rates });
});

app.post("/rates", requireAuth, async (req, res) => {
  const db = await initializeDatabase();
  const { vehicle_type, hourly_rate } = req.body;
  await db.run(
    `INSERT INTO parking_rates (vehicle_type, hourly_rate)
     VALUES (?, ?)
     ON DUPLICATE KEY UPDATE hourly_rate = VALUES(hourly_rate)`,
    [vehicle_type, hourly_rate]
  );
  req.session.flash = { type: "success", message: "Rate saved successfully." };
  return res.redirect("/rates");
});

app.get("/records", requireAuth, async (req, res) => {
  const db = await initializeDatabase();

  const activeRecords = await db.all(`
    SELECT
      pr.record_id,
      v.plate_number,
      v.vehicle_type,
      v.brand,
      v.vehicle_model,
      v.year_model,
      v.powertrain,
      ps.slot_number,
      pr.entry_time,
      pr.status
    FROM parking_records pr
    INNER JOIN vehicles v ON pr.vehicle_id = v.vehicle_id
    INNER JOIN parking_slots ps ON pr.slot_id = ps.slot_id
    WHERE pr.status = 'parked'
    ORDER BY pr.entry_time ASC
  `);

  const completedRecords = await db.all(`
    SELECT
      pr.record_id,
      v.plate_number,
      v.vehicle_type,
      ps.slot_number,
      pr.entry_time,
      pr.exit_time,
      pr.total_fee,
      p.payment_method,
      p.payment_time
    FROM parking_records pr
    INNER JOIN vehicles v ON pr.vehicle_id = v.vehicle_id
    INNER JOIN parking_slots ps ON pr.slot_id = ps.slot_id
    LEFT JOIN payments p ON p.record_id = pr.record_id
    WHERE pr.status = 'completed'
    ORDER BY pr.record_id DESC
    LIMIT 15
  `);

  const vehicles = await db.all(`
    SELECT v.vehicle_id, v.plate_number, v.vehicle_type, v.brand, v.vehicle_model, v.year_model, v.powertrain,
           CONCAT(o.first_name, ' ', o.last_name) AS owner_name
    FROM vehicles v
    INNER JOIN owners o ON v.owner_id = o.owner_id
    WHERE v.is_archived = 0 AND o.is_archived = 0
    ORDER BY v.plate_number ASC
  `);

  const slots = await db.all(`
    SELECT ps.*, l.name AS location_name
    FROM parking_slots ps
    INNER JOIN locations l ON ps.location_id = l.location_id
    WHERE ps.slot_status = 'available' AND ps.is_archived = 0 AND l.is_archived = 0
    ORDER BY l.name ASC, ps.slot_number ASC
  `);

  return res.render("records", {
    title: "Parking Records",
    activeRecords,
    completedRecords,
    vehicles,
    slots
  });
});

app.post("/records/check-in", requireAuth, async (req, res) => {
  const db = await initializeDatabase();
  const { vehicle_id, slot_id, redirect_to } = req.body;
  const redirectTo = redirect_to || "/records";

  const existingActive = await db.get(
    "SELECT record_id FROM parking_records WHERE vehicle_id = ? AND status = 'parked'",
    [vehicle_id]
  );
  if (existingActive) {
    req.session.flash = { type: "error", message: "This vehicle is already checked in." };
    return res.redirect(redirectTo);
  }

  const vehicle = await db.get("SELECT vehicle_type FROM vehicles WHERE vehicle_id = ?", [vehicle_id]);
  const slot = await db.get("SELECT slot_status, slot_type FROM parking_slots WHERE slot_id = ?", [slot_id]);

  if (!vehicle || !slot) {
    req.session.flash = { type: "error", message: "Vehicle or slot not found." };
    return res.redirect(redirectTo);
  }

  if (slot.slot_status !== "available") {
    req.session.flash = { type: "error", message: "Selected slot is not available." };
    return res.redirect(redirectTo);
  }

  if (vehicle.vehicle_type !== slot.slot_type) {
    req.session.flash = { type: "error", message: "Vehicle type does not match slot type." };
    return res.redirect(redirectTo);
  }

  const rate = await db.get("SELECT rate_id FROM parking_rates WHERE vehicle_type = ?", [vehicle.vehicle_type]);
  if (!rate) {
    req.session.flash = { type: "error", message: "No rate configured for this vehicle type." };
    return res.redirect(redirectTo);
  }

  await db.run(
    `INSERT INTO parking_records (vehicle_id, slot_id, rate_id, handled_by, entry_time, status)
     VALUES (?, ?, ?, ?, NOW(), 'parked')`,
    [vehicle_id, slot_id, rate.rate_id, req.session.user.user_id]
  );

  await db.run("UPDATE parking_slots SET slot_status = 'occupied' WHERE slot_id = ?", [slot_id]);
  req.session.flash = { type: "success", message: "Vehicle checked in successfully." };
  return res.redirect(redirectTo);
});

app.post("/records/check-out/:recordId", requireAuth, async (req, res) => {
  const db = await initializeDatabase();
  const recordId = Number(req.params.recordId);
  const { payment_method, reference_no, redirect_to } = req.body;
  const redirectTo = redirect_to || "/records";

  const record = await db.get(`
    SELECT pr.*, r.hourly_rate
    FROM parking_records pr
    INNER JOIN parking_rates r ON pr.rate_id = r.rate_id
    WHERE pr.record_id = ? AND pr.status = 'parked'
  `, [recordId]);

  if (!record) {
    req.session.flash = { type: "error", message: "Active parking record not found." };
    return res.redirect(redirectTo);
  }

  const entryTime = new Date(record.entry_time);
  const now = new Date();
  const diffHours = Math.max(1, Math.ceil((now - entryTime) / (1000 * 60 * 60)));
  const totalFee = Number((diffHours * Number(record.hourly_rate)).toFixed(2));

  await db.run(
    `UPDATE parking_records
     SET exit_time = NOW(),
         total_fee = ?,
         status = 'completed',
         handled_by = ?
     WHERE record_id = ?`,
    [totalFee, req.session.user.user_id, recordId]
  );

  await db.run(
    `INSERT INTO payments (record_id, amount, payment_method, payment_time, reference_no, status)
     VALUES (?, ?, ?, NOW(), ?, 'paid')`,
    [recordId, totalFee, payment_method, reference_no || null]
  );

  await db.run("UPDATE parking_slots SET slot_status = 'available' WHERE slot_id = ?", [record.slot_id]);
  req.session.flash = {
    type: "success",
    message: `Check-out completed. Total fee: PHP ${totalFee.toFixed(2)}`
  };
  return res.redirect(redirectTo);
});

app.get("/users", requireAuth, requireAdmin, async (req, res) => {
  const db = await initializeDatabase();
  const users = await db.all(`
    SELECT user_id, first_name, middle_name, last_name, email_address, role, created_at
    FROM users
    ORDER BY user_id DESC
  `);
  return res.render("users", { title: "Users", users });
});

app.post("/users", requireAuth, requireAdmin, async (req, res) => {
  const db = await initializeDatabase();
  const bcrypt = require("bcryptjs");
  const { first_name, middle_name, last_name, email_address, role, password } = req.body;
  const hash = await bcrypt.hash(password, 10);
  await db.run(
    `INSERT INTO users (first_name, middle_name, last_name, email_address, password_hash, role)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [first_name, middle_name || null, last_name, email_address, hash, role]
  );
  req.session.flash = { type: "success", message: "User account created." };
  return res.redirect("/users");
});

app.use((error, req, res, next) => {
  console.error(error);
  const detail =
    process.env.NODE_ENV === "development" && error && error.message
      ? String(error.message)
      : "An unexpected error occurred. Please review the submitted data.";
  req.session.flash = { type: "error", message: detail };
  if (!req.session.user) return res.redirect("/login");
  /* Avoid broken Referrer loops; send authenticated users to a known page */
  return res.redirect("/dashboard");
});

initializeDatabase()
  .then(() => {
    app.listen(PORT, () => {
      console.log(`Parking Management System running on http://localhost:${PORT}`);
    });
  })
  .catch((error) => {
    console.error("Database initialization failed:", error);
    process.exit(1);
  });
