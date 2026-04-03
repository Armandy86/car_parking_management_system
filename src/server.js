require("dotenv").config();
const express = require("express");
const path = require("path");
const session = require("express-session");
const { initializeDatabase } = require("./db");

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
  delete req.session.flash;
  next();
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

app.get("/dashboard", requireAuth, async (req, res) => {
  const db = await initializeDatabase();

  const stats = await db.get(`
    SELECT
      (SELECT COUNT(*) FROM owners) AS owners_count,
      (SELECT COUNT(*) FROM vehicles) AS vehicles_count,
      (SELECT COUNT(*) FROM parking_slots) AS slots_count,
      (SELECT COUNT(*) FROM parking_records WHERE status = 'parked') AS currently_parked,
      (SELECT IFNULL(SUM(total_fee), 0) FROM parking_records WHERE status = 'completed') AS total_revenue
  `);

  const recentRecords = await db.all(`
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
    ORDER BY pr.record_id DESC
    LIMIT 8
  `);

  const mapSlots = await db.all(`
    SELECT
      ps.slot_id,
      ps.slot_number,
      ps.slot_type,
      ps.slot_status,
      pr.record_id,
      pr.entry_time,
      v.vehicle_id,
      v.plate_number,
      v.vehicle_type,
      v.brand,
      v.color,
      CONCAT(o.first_name, ' ', o.last_name) AS owner_name
    FROM parking_slots ps
    LEFT JOIN parking_records pr
      ON ps.slot_id = pr.slot_id AND pr.status = 'parked'
    LEFT JOIN vehicles v ON pr.vehicle_id = v.vehicle_id
    LEFT JOIN owners o ON v.owner_id = o.owner_id
    WHERE ps.is_archived = 0
    ORDER BY ps.slot_number ASC
  `);

  const availableVehicles = await db.all(`
    SELECT
      v.vehicle_id,
      v.plate_number,
      v.vehicle_type,
      v.brand,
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

  return res.render("dashboard", {
    title: "Dashboard",
    stats,
    recentRecords,
    mapSlots,
    availableVehicles,
    filledCount,
    emptyCount,
    maintenanceCount
  });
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
      CONCAT(o.first_name, ' ', o.last_name) AS owner_name
    FROM parking_slots ps
    LEFT JOIN parking_records pr
      ON ps.slot_id = pr.slot_id
      AND pr.status = 'parked'
    LEFT JOIN vehicles v ON pr.vehicle_id = v.vehicle_id
    LEFT JOIN owners o ON v.owner_id = o.owner_id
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
  return res.render("vehicles", { title: "Vehicles", vehicles, archived, owners });
});

app.post("/vehicles", requireAuth, async (req, res) => {
  const db = await initializeDatabase();
  const { owner_id, plate_number, vehicle_type, brand, color } = req.body;
  await db.run(
    `INSERT INTO vehicles (owner_id, plate_number, vehicle_type, brand, color)
     VALUES (?, ?, ?, ?, ?)`,
    [owner_id, plate_number.toUpperCase(), vehicle_type, brand || null, color]
  );
  req.session.flash = { type: "success", message: "Vehicle added successfully." };
  return res.redirect("/vehicles");
});

app.post("/vehicles/:id/edit", requireAuth, async (req, res) => {
  const db = await initializeDatabase();
  const { owner_id, plate_number, vehicle_type, brand, color } = req.body;
  await db.run(
    `UPDATE vehicles SET owner_id=?, plate_number=?, vehicle_type=?, brand=?, color=?
     WHERE vehicle_id=?`,
    [owner_id, plate_number.toUpperCase(), vehicle_type, brand || null, color, req.params.id]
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
  const slots   = await db.all("SELECT * FROM parking_slots WHERE is_archived = 0 ORDER BY slot_number ASC");
  const archived = await db.all("SELECT * FROM parking_slots WHERE is_archived = 1 ORDER BY slot_number ASC");
  return res.render("slots", { title: "Parking Slots", slots, archived });
});

app.post("/slots", requireAuth, async (req, res) => {
  const db = await initializeDatabase();
  const { slot_number, slot_type, slot_status } = req.body;
  await db.run(
    `INSERT INTO parking_slots (slot_number, slot_type, slot_status)
     VALUES (?, ?, ?)`,
    [slot_number.toUpperCase(), slot_type, slot_status]
  );
  req.session.flash = { type: "success", message: "Parking slot added." };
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
    SELECT v.vehicle_id, v.plate_number, v.vehicle_type, CONCAT(o.first_name, ' ', o.last_name) AS owner_name
    FROM vehicles v
    INNER JOIN owners o ON v.owner_id = o.owner_id
    ORDER BY v.plate_number ASC
  `);

  const slots = await db.all(`
    SELECT * FROM parking_slots
    WHERE slot_status = 'available'
    ORDER BY slot_number ASC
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
  req.session.flash = {
    type: "error",
    message: "An unexpected error occurred. Please review the submitted data."
  };
  if (!req.session.user) return res.redirect("/login");
  return res.redirect("back");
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
