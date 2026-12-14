// Dispute resolution timestamp: additive only. down() refuses —
// resolved_at is resolution history; rollback = restore from backup,
// never deploy below this version once data exists.
//
// Backfill is provable-only. Before this migration the only record of
// WHEN a dispute was resolved is the invoice_events audit trigger
// (migration 0006): resolveDispute flips the invoice out of DISPUTED
// in the same transaction that marks the dispute RESOLVED, so that
// transition's effective_at is the resolution moment. That inference
// is only unambiguous when the invoice has exactly ONE dispute ever
// (and it is RESOLVED) and exactly ONE exit-from-DISPUTED transition
// at/after the dispute was created. Every other legacy RESOLVED
// dispute keeps resolved_at NULL — unknown, never invented — and the
// impact resolution-time metric reports that unknown honestly.
exports.up = pgm => pgm.sql(`
ALTER TABLE disputes ADD COLUMN resolved_at timestamptz;
UPDATE disputes d
   SET resolved_at = ev.effective_at
  FROM invoice_events ev
 WHERE ev.invoice_id = d.invoice_id
   AND d.status = 'RESOLVED'
   AND d.resolved_at IS NULL
   AND ev.kind = 'invoice transition'
   AND ev.details->>'priorStatus' = 'DISPUTED'
   AND ev.details->>'status' IS DISTINCT FROM 'DISPUTED'
   AND ev.effective_at >= d.created_at
   AND (SELECT count(*) FROM disputes d2 WHERE d2.invoice_id = d.invoice_id) = 1
   AND (SELECT count(*) FROM invoice_events ev2
         WHERE ev2.invoice_id = d.invoice_id
           AND ev2.kind = 'invoice transition'
           AND ev2.details->>'priorStatus' = 'DISPUTED'
           AND ev2.details->>'status' IS DISTINCT FROM 'DISPUTED'
           AND ev2.effective_at >= d.created_at) = 1;
CREATE INDEX disputes_resolved_at ON disputes(resolved_at) WHERE resolved_at IS NOT NULL;
`);
exports.down = () => { throw Error("0023 dispute resolution history must be retained; restore from backup to roll back"); };
