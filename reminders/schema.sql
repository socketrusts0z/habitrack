CREATE TABLE IF NOT EXISTS devices (
    id TEXT PRIMARY KEY,
    subscription TEXT NOT NULL UNIQUE,
    preferences TEXT NOT NULL,
    revision INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS deliveries (
    device TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
    slot TEXT NOT NULL,
    created INTEGER NOT NULL,
    PRIMARY KEY (device, slot)
);
CREATE INDEX IF NOT EXISTS delivery_age ON deliveries(created);

CREATE TABLE IF NOT EXISTS delivery_results (
    device TEXT NOT NULL,
    slot TEXT NOT NULL,
    attempt INTEGER NOT NULL,
    outcome TEXT NOT NULL,
    http_status INTEGER,
    updated INTEGER NOT NULL,
    PRIMARY KEY (device, slot),
    FOREIGN KEY (device, slot) REFERENCES deliveries(device, slot) ON DELETE CASCADE
);
