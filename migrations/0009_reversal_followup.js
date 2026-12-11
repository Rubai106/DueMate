exports.up = pgm => pgm.sql(`
 CREATE TABLE allocation_reviews(
   original_payment integer PRIMARY KEY REFERENCES allocation_reversals(payment_id),
   owner_id integer NOT NULL REFERENCES users(id), reason text NOT NULL,
   applied integer NOT NULL CHECK(applied>=0), new_payment integer UNIQUE REFERENCES payments(id),
   reviewed_at timestamptz NOT NULL DEFAULT now()
 );
`);
exports.down=()=>{throw Error("Retain allocation review history");};
