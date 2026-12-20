// The seeded sample workspaces carry business-facing names: the
// distributor name is shown to staff and retailers (promise labels,
// workspace console, settings), so it says "sample", not "demo".
// Only the exact seeded names are renamed — a workspace the owner
// renamed themselves is left alone. Fresh databases get the sample
// names from the seed; this covers databases seeded earlier.
exports.up = (pgm) => pgm.sql(`
  UPDATE distributors SET name = 'DueMate sample distributor'
    WHERE id = 1 AND name = 'DueMate demo distributor';
  UPDATE distributors SET name = 'Sample Distributor 2'
    WHERE id = 2 AND name = 'Demo Distributor 2';
`);
exports.down = () => { throw Error("Preserve sample workspace names"); };
