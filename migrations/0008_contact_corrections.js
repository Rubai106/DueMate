exports.up = pgm => pgm.sql(`
  CREATE TABLE contact_corrections(
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, shop_id integer NOT NULL REFERENCES shops(id),
    owner_id integer NOT NULL REFERENCES users(id), reason text NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
  );
`);
exports.down = () => { throw Error("Contact correction history must be preserved"); };
