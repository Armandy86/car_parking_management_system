<<<<<<< HEAD
# car_parking_management_system
=======
# Enterprise Parking Management System

Professional and minimalistic web-based parking management system based on your ERD.

## Features

- Authentication and session-based access control
- Owner management
- Vehicle management
- Parking slot management
- Parking rate management
- Parking check-in and check-out workflow
- Automatic parking fee computation based on hourly rates
- Payment recording
- Admin-only user management
- Dashboard with operational and revenue summary

## Technology Stack

- Node.js + Express
- SQLite database
- EJS templates
- Plain CSS (minimal and professional UI)

## ERD Tables Implemented

- `owners`
- `vehicles`
- `parking_slots`
- `parking_rates`
- `users`
- `parking_records`
- `payments`

Additional enterprise-ready constraints were included:
- foreign keys
- unique keys (plate numbers, slot numbers, emails)
- status checks
- timestamps
- indexing for common queries

## Setup and Run

1. Open terminal in the project folder:
   - `cd /Users/armandybollozos/enterprise_database_parking`
2. Install dependencies:
   - `npm install`
3. Start the app:
   - `npm start`
4. Open browser:
   - [http://localhost:3000](http://localhost:3000)

## Default Admin Account

- Email: `admin@parking.local`
- Password: `Admin@123`

You can create additional staff/admin accounts in the **Users** module after login.

## Important Notes

- Database file is auto-created as `database.sqlite`.
- SQL schema reference is available in `database_schema.sql`.
- Update `SESSION_SECRET` environment variable for better security in production.
- Parking map car image path is `public/images/car-placeholder.svg`.
- To use your own car photo, replace that file or update the image source in `views/parking-spaces.ejs`.
>>>>>>> 63332f3 (update)
