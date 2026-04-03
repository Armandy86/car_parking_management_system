-- LTO plate letter → region labels (used by the app for Philippine plate hints).
--
-- In Navicat: connect to the SAME MySQL server as your app, then open the database
-- named in your .env file (default: parking_management). This is a TABLE inside
-- that database — there is no separate "LTO" database.
--
-- Run this whole script once on that database (Query → New Query → paste → Run).

CREATE TABLE IF NOT EXISTS lto_plate_regions (
  letter CHAR(1) NOT NULL,
  region_name VARCHAR(255) NOT NULL,
  sort_order TINYINT UNSIGNED NOT NULL DEFAULT 0,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (letter)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Seed A–Z if rows are missing (safe to re-run: skips existing letters)
INSERT IGNORE INTO lto_plate_regions (letter, region_name, sort_order) VALUES
('A', 'Ilocos Region', 0),
('B', 'Cagayan Valley', 1),
('C', 'Central Luzon', 2),
('D', 'CALABARZON', 3),
('E', 'Bicol Region', 4),
('F', 'Western Visayas', 5),
('G', 'Central Visayas', 6),
('H', 'Eastern Visayas', 7),
('I', 'Zamboanga Peninsula', 8),
('J', 'Northern Mindanao', 9),
('K', 'Davao Region', 10),
('L', 'Soccsksargen', 11),
('M', 'BARMM (Bangsamoro)', 12),
('N', 'National Capital Region (NCR)', 13),
('O', 'Reserved — verify at LTO', 14),
('P', 'Cordillera Administrative Region (CAR)', 15),
('Q', 'MIMAROPA', 16),
('R', 'Western Visayas (alternate series)', 17),
('S', 'Central Visayas (alternate series)', 18),
('T', 'Eastern Visayas (alternate series)', 19),
('U', 'Northern Mindanao (alternate series)', 20),
('V', 'Davao Region (alternate series)', 21),
('W', 'Soccsksargen (alternate series)', 22),
('X', 'Zamboanga Peninsula (alternate series)', 23),
('Y', 'BARMM (alternate series)', 24),
('Z', 'Caraga Region', 25);
