require("dotenv").config();
const mysql  = require("mysql2/promise");
const bcrypt = require("bcryptjs");

let dbWrapper = null;

async function initializeDatabase() {
  if (dbWrapper) return dbWrapper;

  const host   = process.env.DB_HOST || "localhost";
  const port   = Number(process.env.DB_PORT) || 3306;
  const user   = process.env.DB_USER || "root";
  const pass   = process.env.DB_PASS || "";
  const dbName = process.env.DB_NAME || "parking_management";

  /* ── 1. Auto-create the database if it doesn't exist ── */
  const boot = await mysql.createConnection({ host, port, user, password: pass });
  await boot.execute(
    `CREATE DATABASE IF NOT EXISTS \`${dbName}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`
  );
  await boot.end();

  /* ── 2. Create connection pool ── */
  const pool = mysql.createPool({
    host,
    port,
    user,
    password: pass,
    database: dbName,
    waitForConnections: true,
    connectionLimit: 10,
    charset: "utf8mb4",
  });

  /* ── 3. Create tables ── */
  const stmts = [
    `CREATE TABLE IF NOT EXISTS owners (
      owner_id       INT PRIMARY KEY AUTO_INCREMENT,
      first_name     VARCHAR(50)  NOT NULL,
      middle_name    VARCHAR(50),
      last_name      VARCHAR(50)  NOT NULL,
      contact_number VARCHAR(20)  NOT NULL,
      email_address  VARCHAR(100) UNIQUE,
      address        VARCHAR(150) NOT NULL,
      is_archived    TINYINT(1)   NOT NULL DEFAULT 0,
      created_at     DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP
    ) ENGINE=InnoDB`,

    `CREATE TABLE IF NOT EXISTS vehicles (
      vehicle_id   INT PRIMARY KEY AUTO_INCREMENT,
      owner_id     INT          NOT NULL,
      plate_number VARCHAR(20)  NOT NULL UNIQUE,
      vehicle_type VARCHAR(20)  NOT NULL,
      brand        VARCHAR(100),
      color        VARCHAR(50)  NOT NULL,
      is_archived  TINYINT(1)   NOT NULL DEFAULT 0,
      created_at   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT chk_vehicle_type CHECK (vehicle_type IN ('car','motorcycle','van','truck')),
      FOREIGN KEY (owner_id) REFERENCES owners(owner_id) ON DELETE RESTRICT ON UPDATE CASCADE
    ) ENGINE=InnoDB`,

    `CREATE TABLE IF NOT EXISTS parking_slots (
      slot_id     INT PRIMARY KEY AUTO_INCREMENT,
      slot_number VARCHAR(20) NOT NULL UNIQUE,
      slot_type   VARCHAR(20) NOT NULL,
      slot_status VARCHAR(20) NOT NULL DEFAULT 'available',
      is_archived TINYINT(1)  NOT NULL DEFAULT 0,
      created_at  DATETIME    NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT chk_slot_type   CHECK (slot_type   IN ('car','motorcycle','van','truck')),
      CONSTRAINT chk_slot_status CHECK (slot_status IN ('available','occupied','maintenance'))
    ) ENGINE=InnoDB`,

    `CREATE TABLE IF NOT EXISTS parking_rates (
      rate_id      INT PRIMARY KEY AUTO_INCREMENT,
      vehicle_type VARCHAR(20)    NOT NULL UNIQUE,
      hourly_rate  DECIMAL(10,2)  NOT NULL,
      CONSTRAINT chk_rate_type CHECK (vehicle_type IN ('car','motorcycle','van','truck')),
      CONSTRAINT chk_rate_val  CHECK (hourly_rate >= 0)
    ) ENGINE=InnoDB`,

    `CREATE TABLE IF NOT EXISTS users (
      user_id        INT PRIMARY KEY AUTO_INCREMENT,
      first_name     VARCHAR(50)  NOT NULL,
      middle_name    VARCHAR(50),
      last_name      VARCHAR(50)  NOT NULL,
      email_address  VARCHAR(100) NOT NULL UNIQUE,
      password_hash  VARCHAR(255) NOT NULL,
      role           VARCHAR(20)  NOT NULL,
      created_at     DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT chk_user_role CHECK (role IN ('admin','staff'))
    ) ENGINE=InnoDB`,

    `CREATE TABLE IF NOT EXISTS parking_records (
      record_id  INT PRIMARY KEY AUTO_INCREMENT,
      vehicle_id INT           NOT NULL,
      slot_id    INT           NOT NULL,
      rate_id    INT           NOT NULL,
      handled_by INT           NOT NULL,
      entry_time DATETIME      NOT NULL,
      exit_time  DATETIME,
      total_fee  DECIMAL(10,2) DEFAULT 0,
      status     VARCHAR(20)   NOT NULL DEFAULT 'parked',
      created_at DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT chk_rec_status CHECK (status IN ('parked','completed','cancelled')),
      FOREIGN KEY (vehicle_id) REFERENCES vehicles(vehicle_id)      ON DELETE RESTRICT ON UPDATE CASCADE,
      FOREIGN KEY (slot_id)    REFERENCES parking_slots(slot_id)    ON DELETE RESTRICT ON UPDATE CASCADE,
      FOREIGN KEY (rate_id)    REFERENCES parking_rates(rate_id)    ON DELETE RESTRICT ON UPDATE CASCADE,
      FOREIGN KEY (handled_by) REFERENCES users(user_id)            ON DELETE RESTRICT ON UPDATE CASCADE
    ) ENGINE=InnoDB`,

    `CREATE TABLE IF NOT EXISTS payments (
      payment_id     INT PRIMARY KEY AUTO_INCREMENT,
      record_id      INT           NOT NULL,
      amount         DECIMAL(10,2) NOT NULL,
      payment_method VARCHAR(50)   NOT NULL,
      payment_time   DATETIME      NOT NULL,
      reference_no   VARCHAR(80),
      status         VARCHAR(20)   NOT NULL DEFAULT 'paid',
      CONSTRAINT chk_pay_method CHECK (payment_method IN ('cash','gcash','card')),
      CONSTRAINT chk_pay_status CHECK (status IN ('paid','void')),
      CONSTRAINT chk_pay_amount CHECK (amount >= 0),
      FOREIGN KEY (record_id) REFERENCES parking_records(record_id) ON DELETE RESTRICT ON UPDATE CASCADE
    ) ENGINE=InnoDB`,

    `CREATE INDEX IF NOT EXISTS idx_vehicles_owner  ON vehicles(owner_id)`,
    `CREATE INDEX IF NOT EXISTS idx_records_vehicle ON parking_records(vehicle_id)`,
    `CREATE INDEX IF NOT EXISTS idx_records_slot    ON parking_records(slot_id)`,
    `CREATE INDEX IF NOT EXISTS idx_records_status  ON parking_records(status)`,
    `CREATE INDEX IF NOT EXISTS idx_payments_record ON payments(record_id)`,
  ];

  for (const sql of stmts) {
    try { await pool.execute(sql); } catch (_) { /* index already exists – ignore */ }
  }

  /* ── 4. Migrations: add is_archived to existing tables if missing ── */
  const migrations = [
    "ALTER TABLE owners        ADD COLUMN is_archived TINYINT(1) NOT NULL DEFAULT 0",
    "ALTER TABLE vehicles      ADD COLUMN is_archived TINYINT(1) NOT NULL DEFAULT 0",
    "ALTER TABLE parking_slots ADD COLUMN is_archived TINYINT(1) NOT NULL DEFAULT 0",
  ];
  for (const m of migrations) {
    try { await pool.execute(m); } catch (_) { /* column already exists – ignore */ }
  }

  /* ── 6. Seed default admin user ── */
  const [adminRows] = await pool.execute(
    "SELECT user_id FROM users WHERE email_address = ?",
    ["admin@parking.local"]
  );
  if (adminRows.length === 0) {
    const hash = await bcrypt.hash("Admin@123", 10);
    await pool.execute(
      `INSERT INTO users (first_name, middle_name, last_name, email_address, password_hash, role)
       VALUES (?, ?, ?, ?, ?, ?)`,
      ["System", "M", "Administrator", "admin@parking.local", hash, "admin"]
    );
  }

  /* ── 7. Seed default parking rates ── */
  const defaultRates = [
    { vehicle_type: "car",        hourly_rate: 50 },
    { vehicle_type: "motorcycle", hourly_rate: 25 },
    { vehicle_type: "van",        hourly_rate: 60 },
    { vehicle_type: "truck",      hourly_rate: 80 },
  ];
  for (const r of defaultRates) {
    await pool.execute(
      `INSERT INTO parking_rates (vehicle_type, hourly_rate) VALUES (?, ?)
       ON DUPLICATE KEY UPDATE vehicle_type = vehicle_type`,
      [r.vehicle_type, r.hourly_rate]
    );
  }

  /* ── 8. Build and cache the db wrapper ── */
  dbWrapper = {
    get: async (sql, params = []) => {
      const [rows] = await pool.execute(sql, params);
      return rows[0] || null;
    },
    all: async (sql, params = []) => {
      const [rows] = await pool.execute(sql, params);
      return rows;
    },
    run: async (sql, params = []) => {
      const [result] = await pool.execute(sql, params);
      return result;
    },
  };

  return dbWrapper;
}

module.exports = { initializeDatabase };
