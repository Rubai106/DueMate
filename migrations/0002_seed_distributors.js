// 0002_seed_distributors — the two demo distributors the seed ships,
// which must exist BEFORE any shop insert (shops.distributor_id FK).
// Same ids and names the old getDb() startup seed wrote, idempotent
// by construction. Also the distributor-1 auto-call settings row the
// old schema.sql inserted; per-distributor rows for other distributors
// are created by startup maintenance (lib/db.ts runStartupMaintenance),
// copying distributor 1's values.

exports.up = (pgm) => {
  pgm.sql(`
    -- distributors.id is GENERATED ALWAYS AS IDENTITY, so explicit
    -- ids need OVERRIDING SYSTEM VALUE (the seed does the same).
    INSERT INTO distributors (id, name) OVERRIDING SYSTEM VALUE VALUES
      (1, 'DueMate demo distributor'),
      (2, 'Demo Distributor 2')
    ON CONFLICT (id) DO NOTHING;
    SELECT setval(pg_get_serial_sequence('distributors', 'id'), COALESCE((SELECT MAX(id) FROM distributors), 1));
    INSERT INTO auto_call_settings (id, distributor_id) OVERRIDING SYSTEM VALUE VALUES (1, 1)
    ON CONFLICT (distributor_id) DO NOTHING;
    -- The explicit id above does NOT advance the sequence (OVERRIDING
    -- SYSTEM VALUE bypasses it), so the next sequence-generated insert
    -- would hand out 1 again and collide on the PK. Advance it past
    -- the highest id in the table, same as distributors above.
    SELECT setval(pg_get_serial_sequence('auto_call_settings', 'id'), COALESCE((SELECT MAX(id) FROM auto_call_settings), 1));
  `);
};

exports.down = (pgm) => {
  pgm.sql(`
    DELETE FROM auto_call_settings WHERE distributor_id = 1;
    DELETE FROM distributors WHERE id IN (1, 2);
  `);
};
