# Final submission checklist (team actions)

> **Historical document (RC4, written 12 Dec 2026 before merge).** Its "based on 0d5273d / not pushed / no CI run" statements describe the branch at that time. RC4 was later merged to `main` as `f2bdd77` (PR #6) and GitHub Actions run #90 was reported green by the team. The current state, score and verification are in [`../final-audit/`](../final-audit/README.md).

Deadlines in earlier records: portal update window 7–15 Dec (team leader only), final submission 24 Dec 24:00 BST, congress day 26 Dec at DIU Ashulia. **The leader must re-verify every date and format in the authenticated portal.** The public pages checked on 12 Dec publish no rubric or format details.

## Before 14 Dec: code
- [ ] Review the branch `improve/duemate-final-2026-12-14` (diff summary in the handoff); merge only after review.
- [ ] Run CI on the branch (GitHub Actions) and confirm green.
- [ ] If the live database was migrated with 0011, confirm the intended platform admin(s) and set `DUEMATE_PLATFORM_ADMIN_USERNAMES` **before** running migration 0012 on it. Read the printed audit afterwards with `node scripts/platform-admin.mjs list`.
- [ ] Set `DUEMATE_TRUSTED_PROXY_HOPS` to match the hosting chain (1 for Render alone).
- [ ] Rotate any credential that has been shared outside the secret store.

## Before 20 Dec: human evidence (the only route to 85+)
- [ ] ≥5 distributor interviews with `validation-packet.md` §1–2; store dated notes; classify by the evidence ladder.
- [ ] Ask each for a written pilot commitment (§3). Count only written ones.
- [ ] Independent Bangla reviewer: held-out set (≥150 cases, `heldout-preparation-guide.md`), then run `scripts/evaluate-heldout.mjs`.
- [ ] Reviewer pass on the retailer strings (`validation-packet.md` §4).
- [ ] One NRB / mentor contribution recorded with consent (§5) and the resulting change linked.
- [ ] Update `rc4/scorecard.md` **only** with what was actually collected.

## Before 24 Dec: submission
- [ ] One-page summary: replace the test counts with the final CI run; add interview and pilot facts if collected.
- [ ] Record the ≤3:00 video from `pitch-script-3min.md` with a human presenter; three timed rehearsals.
- [ ] Deck: `DueMate-RC4.pptx`, rebuilt with `python3 CONGRESS/rc4/build-deck.py` if screenshots change.
- [ ] AI provenance: team roster and individual contributions confirmed by the leader.
- [ ] Final scan: no "first/only/unique" claims for Bangla calls or promise dates; no live-call or real-payment claims; no competitor price presented as DueMate's.
