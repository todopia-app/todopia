-- +goose Up
-- The calendar's weather (weather spec §6): weather 1 off, 2 day, 3 day and hour; the place's display name and its
-- coordinates (rounded to 2 decimals by the codec; no place = '' and 0, 0); temperature_unit 1 auto, 2 Celsius,
-- 3 Fahrenheit. 00037 is the unmerged feature/hide-night's.
ALTER TABLE user_settings ADD COLUMN weather smallint NOT NULL DEFAULT 1
    CHECK (weather BETWEEN 1 AND 3);
ALTER TABLE user_settings ADD COLUMN weather_place text NOT NULL DEFAULT '';
ALTER TABLE user_settings ADD COLUMN weather_lat double precision NOT NULL DEFAULT 0;
ALTER TABLE user_settings ADD COLUMN weather_lon double precision NOT NULL DEFAULT 0;
ALTER TABLE user_settings ADD COLUMN temperature_unit smallint NOT NULL DEFAULT 1
    CHECK (temperature_unit BETWEEN 1 AND 3);

-- +goose Down
ALTER TABLE user_settings DROP COLUMN temperature_unit;
ALTER TABLE user_settings DROP COLUMN weather_lon;
ALTER TABLE user_settings DROP COLUMN weather_lat;
ALTER TABLE user_settings DROP COLUMN weather_place;
ALTER TABLE user_settings DROP COLUMN weather;
