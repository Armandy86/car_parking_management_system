PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS owners (
  owner_id INTEGER PRIMARY KEY AUTOINCREMENT,
  first_name VARCHAR(50) NOT NULL,
  middle_name VARCHAR(50),
  last_name VARCHAR(50) NOT NULL,
  contact_number VARCHAR(20) NOT NULL,
  email_address VARCHAR(100) UNIQUE,
  address VARCHAR(150) NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS vehicles (
  vehicle_id INTEGER PRIMARY KEY AUTOINCREMENT,
  owner_id INTEGER NOT NULL,
  plate_number VARCHAR(20) NOT NULL UNIQUE,
  vehicle_type VARCHAR(20) NOT NULL CHECK(vehicle_type IN ('car', 'motorcycle', 'van', 'truck')),
  color VARCHAR(50) NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (owner_id) REFERENCES owners(owner_id) ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS parking_slots (
  slot_id INTEGER PRIMARY KEY AUTOINCREMENT,
  slot_number VARCHAR(20) NOT NULL UNIQUE,
  slot_type VARCHAR(20) NOT NULL CHECK(slot_type IN ('car', 'motorcycle', 'van', 'truck')),
  slot_status VARCHAR(20) NOT NULL DEFAULT 'available' CHECK(slot_status IN ('available', 'occupied', 'maintenance')),
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS parking_rates (
  rate_id INTEGER PRIMARY KEY AUTOINCREMENT,
  vehicle_type VARCHAR(20) NOT NULL UNIQUE CHECK(vehicle_type IN ('car', 'motorcycle', 'van', 'truck')),
  hourly_rate DECIMAL(10,2) NOT NULL CHECK(hourly_rate >= 0)
);

CREATE TABLE IF NOT EXISTS users (
  user_id INTEGER PRIMARY KEY AUTOINCREMENT,
  first_name VARCHAR(50) NOT NULL,
  middle_name VARCHAR(50),
  last_name VARCHAR(50) NOT NULL,
  email_address VARCHAR(100) NOT NULL UNIQUE,
  password_hash VARCHAR(255) NOT NULL,
  role VARCHAR(20) NOT NULL CHECK(role IN ('admin', 'staff')),
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS parking_records (
  record_id INTEGER PRIMARY KEY AUTOINCREMENT,
  vehicle_id INTEGER NOT NULL,
  slot_id INTEGER NOT NULL,
  rate_id INTEGER NOT NULL,
  handled_by INTEGER NOT NULL,
  entry_time DATETIME NOT NULL,
  exit_time DATETIME,
  total_fee DECIMAL(10,2) DEFAULT 0,
  status VARCHAR(20) NOT NULL DEFAULT 'parked' CHECK(status IN ('parked', 'completed', 'cancelled')),
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (vehicle_id) REFERENCES vehicles(vehicle_id) ON DELETE RESTRICT ON UPDATE CASCADE,
  FOREIGN KEY (slot_id) REFERENCES parking_slots(slot_id) ON DELETE RESTRICT ON UPDATE CASCADE,
  FOREIGN KEY (rate_id) REFERENCES parking_rates(rate_id) ON DELETE RESTRICT ON UPDATE CASCADE,
  FOREIGN KEY (handled_by) REFERENCES users(user_id) ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS payments (
  payment_id INTEGER PRIMARY KEY AUTOINCREMENT,
  record_id INTEGER NOT NULL,
  amount DECIMAL(10,2) NOT NULL CHECK(amount >= 0),
  payment_method VARCHAR(50) NOT NULL CHECK(payment_method IN ('cash', 'gcash', 'card')),
  payment_time DATETIME NOT NULL,
  reference_no VARCHAR(80),
  status VARCHAR(20) NOT NULL DEFAULT 'paid' CHECK(status IN ('paid', 'void')),
  FOREIGN KEY (record_id) REFERENCES parking_records(record_id) ON DELETE RESTRICT ON UPDATE CASCADE
);
