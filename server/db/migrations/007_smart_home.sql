-- Rooms for the lights & climate screen. The devices themselves live in openHAB / Home Assistant;
-- the hub only remembers which room each one belongs to.
CREATE TABLE rooms (
  id         INTEGER PRIMARY KEY,
  name       TEXT NOT NULL,
  floor      TEXT,                   -- optional heading to group rooms by (e.g. "Main floor")
  sort       INTEGER NOT NULL DEFAULT 0,
  climate_id TEXT                    -- a thermostat or temperature sensor, e.g. 'ha:climate.living_room'
);

-- A light shown in a room. device_id is '<source>:<id>', e.g. 'openhab:Light_Bar' or 'ha:light.porch'.
CREATE TABLE room_lights (
  device_id TEXT PRIMARY KEY,
  room_id   INTEGER NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  label     TEXT,                    -- shorter name for the room card; NULL = the device's own name
  sort      INTEGER NOT NULL DEFAULT 0
);

-- UniFi Protect cameras that pop up on screens when they see a person.
CREATE TABLE cameras (
  camera_id TEXT PRIMARY KEY,
  label     TEXT,                    -- e.g. "Front door"; NULL = the camera's own name
  popup     INTEGER NOT NULL DEFAULT 0
);
