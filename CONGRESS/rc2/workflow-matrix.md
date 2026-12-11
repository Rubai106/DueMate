# RC2 workflow and route matrix

The route index below carries the RC1 source trace forward. The RC2 acceptance rows identify changes and distinguish the evidence available for them. Each row names its entry point, access check, domain call and principal data family. A test reference points to a suite that mentions the route. Some checks inspect source. The reference alone does not certify an interactive workflow. The specific journeys observed in Chromium and PostgreSQL are in the release register.

| Request | UI or caller | Access boundary | Domain calls in handler | Data family | Verification |
|---|---|---|---|---|---|
| POST `/api/payments/history` | Settlement, historical payment review | Authenticated owner, tenant, CSRF | decideHistory | historical_cases, historical_decisions, historical_provider_claims, payments | PostgreSQL upgrade and reversal test |
| GET `/api/admin/preflight` | Administration | requireAdmin | runPreflight | maintenance_runs, calls, browser_negotiations; preflight reads | Test reference · preflight-0150.test.ts |
| POST `/api/admin/retention/run` | Administration | requireAdmin | runRetentionCleanup | calls, browser_negotiations, maintenance_runs and TTS cache | Test reference · retention-0122.test.ts |
| POST `/api/auth/change-password` | login/page.tsx | session or login | getSessionUser, getUserById, setUserPassword | users, sessions, login_attempts | Test reference · auth.test.ts |
| GET/POST `/api/auth/demo` | login/page.tsx | session or login | demoEntryAvailable, getUserByUsername, createSession | users, sessions, login_attempts | Test reference · demo-entry-disclosure-0121.test.ts |
| POST `/api/auth/login` | login/page.tsx | session or login | isLoginLocked, getUserByUsername, recordLoginFailure, resetLoginFailures, createSession | users, sessions, login_attempts | Browser journey · rehearsal.json |
| POST `/api/auth/logout` | PolicyPanel.tsx, StaffBar.tsx | session or login | deleteSession | users, sessions, login_attempts | Test reference · auth.test.ts |
| GET `/api/auth/me` | PolicyPanel.tsx, StaffBar.tsx | session or login | getMePayload | users, sessions, login_attempts | Test reference · auth.test.ts |
| GET `/api/auth/status` | Login and account | session or login | getMePayload | users, sessions, login_attempts | Implemented; source trace |
| POST `/api/call/asr` | LiveCall.tsx | requireStaffUser, requireAiRateLimit | listInvoices, canPhoneCall, groqTranscribe | provider ASR adapter, rate limit | Test reference · asr-gate.test.ts |
| GET `/api/call/audio` | Call Queue | staff or provider transport | readFile | browser_negotiations, calls, shop_permissions, promises, agreement_evidence | Test reference · security.test.ts |
| POST/GET `/api/call/media-twiml` | Call Queue | staff or provider transport | getCallBySid | browser_negotiations, calls, shop_permissions, promises, agreement_evidence | Frozen transport / no cellular proof |
| POST `/api/call/outbound` | PhoneCallButton.tsx | requireStaffUser | requestPhoneCall | browser_negotiations, calls, shop_permissions, promises, agreement_evidence | Frozen transport / no cellular proof |
| POST `/api/call/respond` | LiveCall.tsx | requireStaffUser, requireAiRateLimit | browserTurn | browser_negotiations, shop_permissions, invoices, promises, escalations, disputes, agreement_evidence | Browser journey · rehearsal.json |
| POST `/api/call/status` | Call Queue | staff or provider transport | applyCallStatusUpdate | browser_negotiations, calls, shop_permissions, promises, agreement_evidence | Frozen transport / no cellular proof |
| POST `/api/call/tts` | LiveCall.tsx | requireStaff, requireAiRateLimit | synthesizeSpeechFile, readFile | TTS cache, rate limit | Test reference · phase3.test.ts |
| POST `/api/call/twiml` | Call Queue | staff or provider transport | getCallBySid, updateCallStatus, synthesizeSpeechFile, getCallHistory, appendCallTurn | browser_negotiations, calls, shop_permissions, promises, agreement_evidence | Frozen transport / no cellular proof |
| GET `/api/calls/auto/recent` | AutoCallLive.tsx | requireStaffUser | getAutoCallSettings, selectAutoCallCandidates, listInvoices, listShops, listRecentCalls | calls, auto_call_settings | Test reference · auto-call.test.ts |
| GET/POST `/api/calls/auto/settings` | AutoCallLive.tsx | requireStaff, requireAdmin | getSessionUser, getAutoCallSettings, saveAutoCallSettings | calls, auto_call_settings | Test reference · auto-call-per-distributor-01117.test.ts |
| GET/POST `/api/calls/auto/tick` | AutoCallLive.tsx | requireStaffUser | tickAuth, previewAutoCallTick, runAutoCallTick | calls, auto_call_settings | Frozen transport / no cellular proof |
| GET `/api/calls` | Call Queue / automation | requireStaffUser | listInvoices, listCallsForInvoice | calls, auto_call_settings | Test reference · tenant-isolation-01116-routes.test.ts |
| POST/GET `/api/deliveries/[id]/photo` | Promises / delivery evidence | requireStaffUser | getPool, ownDelivery, withTx | deliveries, delivery_photos | Test reference · delivery-evidence-0150.test.ts |
| POST `/api/deliveries/confirm` | PromisePanel.tsx | requireStaffUser | confirmDeliveryCommand | deliveries, delivery_decisions, delivery_photos, promises, instalment_plans, invoices | Test reference · delivery-autoshift.test.ts |
| POST `/api/disputes/resolve` | CallPanel.tsx, DisputeResolveCard.tsx | requireStaffUser | tenantInvoice, resolveDispute | disputes, invoices, promises | Test reference · calls.test.ts |
| POST `/api/disputes` | CallPanel.tsx, LiveCall.tsx | requireStaffUser | tenantInvoice, openDispute | disputes, invoices | Test reference · security.test.ts |
| POST `/api/escalations/assign` | PolicyPanel.tsx | requireStaffUser | listEscalations, resolveAssignee, assignEscalation | escalations, users | Test reference · escalations-assign.test.ts |
| POST `/api/escalations` | PolicyPanel.tsx | requireStaffUser | listInvoices, resolveAssignee, createEscalation | escalations, users | Test reference · escalations-assign.test.ts |
| GET `/api/health` | Health check | public | Route response | provider reachability, read-only | Test reference · review-01116-tick-health.test.ts |
| POST `/api/import/confirm` | ImportPanel.tsx | requireStaffUser | confirmImportAtomic | OCR drafts; confirmed import writes shops and invoices | Test reference · phone-warning-0140.test.ts |
| POST `/api/import/ocr` | ImportPanel.tsx | requireStaffUser | writeFile, runTesseract, unlink, listShops | transient private image, TSV drafts; no financial writes | Test reference · ocr-hardening-0170.test.ts |
| GET/POST `/api/invoices` | AddForms.tsx | requireStaffUser | listInvoices, listShops, createInvoice | shops, invoices | Test reference · security.test.ts |
| POST/GET `/api/payments/bkash/callback` | Settlement | staff or owner; provider callback on return | listInvoices, invoiceLabel, parsePostPaymentId, loadAttempt, verifyBkashAttempt | payments, payment_attempts, reconciliation items, invoices, receipts | Controlled provider tests · no commercial posting |
| POST `/api/payments/bkash/reconcile` | BkashReconciliationPanel.tsx | requireAdminUser | listInvoices, getPaymentAttempt, invoiceIsMine, verifyBkashAttempt, getPaymentReconciliation | payments, payment_attempts, reconciliation items, invoices, receipts | Controlled provider tests · no commercial posting |
| GET `/api/payments/bkash/status` | Settlement | requireStaffUser | getPaymentAttempt, listInvoices | payments, payment_attempts, reconciliation items, invoices, receipts | Controlled provider tests · no commercial posting |
| POST `/api/payments/bkash/trx-note` | SettlementBlocks.tsx | requireStaffUser | tenantInvoice, recordBkashTrxNote | transaction note on the retailer invoice | Controlled provider tests · no commercial posting |
| POST `/api/payments/cash/confirm` | SettlementBlocks.tsx | requireAdminUser | confirmCashPaymentAtomic | payments, invoices, promises, instalment_plans, agreement_evidence | Browser journey · rehearsal.json |
| POST `/api/payments/cash` | SettlementBlocks.tsx | requireStaffUser | tenantInvoice, recordCashPaymentAtomic | payments, invoices | Browser journey · rehearsal.json |
| POST `/api/payments/cash/unreferenced` | SettlementBlocks.tsx | requireStaffUser | listShops, recordUnreferencedCashAtomic | payments, shops | Test reference · offline-cash.test.ts |
| POST `/api/payments/reverse` | Settlement | requireAdminUser | reverseAllocation | allocation_reversals, payments, invoice_events, invoices | Implemented; source trace |
| POST `/api/payments/simulate` | Settlement | requireStaffUser | previewSimulation | dataset_settings, invoices, simulation_previews | Simulated · handler tests |
| POST `/api/permissions` | PolicyPanel.tsx | requireStaffUser | listShops, setPermission | shop_permissions, consent_events | Test reference · phase2.test.ts |
| POST `/api/promises/close` | PromisePanel.tsx | requireStaffUser | tenantPromise, closePromise | promises, receipts, instalment_plans | Test reference · phase4.test.ts |
| POST `/api/promises/delay` | Promises | requireStaffUser | tenantPromise, tenantInvoice, getDeliveryById, applyDeliveryShift | promises, instalment_plans, invoices, receipts, agreement_evidence | Test reference · delivery-autoshift.test.ts |
| GET/POST `/api/promises` | InstalmentPlanLock.tsx, PromisePanel.tsx | requireStaffUser | listPromises, tenantInvoice, getPool, lockPromiseAtomic | promises, instalment_plans, invoices, receipts, agreement_evidence | Browser journey · rehearsal.json |
| GET `/api/receipts/verify` | PromiseProof verifier | public reference | verifyReceipt | agreement_evidence, receipts, promises, allocation_reversals | Test reference · phase3.test.ts |
| POST `/api/retailer/agreement` | retailer/AgreementActions.tsx | requireRetailer | retailerAgreement | retailer_proposals, invoices, businesses, promises, instalment_plans, agreement_evidence, escalations | Browser journey · rehearsal.json |
| POST `/api/retailer/cap` | retailer/RetailerActions.tsx | requireRetailer | retailerShop, setShopWeeklyCap | businesses, capacity_events | Test reference · retailer-cap.test.ts |
| POST `/api/retailer/capacity-link` | retailer/CapacityLink.tsx | requireRetailer | capacityMembership | shops, businesses, capacity_invitations, capacity_events | Implemented; source trace |
| POST `/api/retailer/confirm` | retailer/RetailerActions.tsx | requireRetailer | confirmCurrentBalance | invoices, allocated_payments, confirmations | Browser journey · rehearsal.json |
| POST `/api/retailer/consent` | retailer/RetailerActions.tsx | requireRetailer | setPermission, permissionForShop | shop_permissions, consent_events, browser_negotiations, retailer_proposals | Test reference · csrf-0190.test.ts |
| POST `/api/retailer/delete-calls` | retailer/RetailerActions.tsx | requireRetailer | scrubCallHistoryForShop | calls, browser_negotiations | Test reference · retention-0122.test.ts |
| POST `/api/retailer/dispute` | retailer/RetailerActions.tsx | requireRetailer | retailerInvoices, openDispute | disputes, invoices | Test reference · phase1.test.ts |
| POST `/api/retailer/links` | RetailerLinkPanel.tsx | requireStaffUser | listShops, mintRetailerLink | shops, retailer_links | Browser journey · rehearsal.json |
| POST `/api/retailer/payments/bkash/create` | retailer/RetailerActions.tsx | requireRetailer | invoiceById, startBkashCheckout | invoices, allocated_payments, payment_attempts | Controlled provider tests · no commercial posting |
| GET/POST/PATCH `/api/shops` | AddForms.tsx | requireStaffUser | listShops, createShop, hasShopWithPhone | shops, businesses, contact_assignments | Test reference · phone-identity-0170.test.ts |
| GET/POST `/api/shops/rule` | PolicyPanel.tsx | requireStaffUser | listShops, getShopRule, setShopRule | shops, businesses, contact_assignments | Test reference · shops-rule.test.ts |
| PATCH `/api/users/[id]` | Administration | requireAdminUser | getUserById, setUserActive, deleteSessionsForUser | users, sessions | Test reference · auth.test.ts |
| GET/POST `/api/users` | admin/AdminPanel.tsx | requireAdminUser | listUsers, getUserByUsername, createUser | users, sessions | Test reference · auth.test.ts |
| GET/POST `/retailer/link` | Retailer portal | retailer session | peekRetailerLinkToken, consumeRetailerLinkToken, createRetailerSessionToken | retailer_links, retailer_sessions | Browser journey · rehearsal.json |

### Page entry points

| Page | Visible workflow |
|---|---|
| `/admin` | Authenticated admin view |
| `/dashboard/add-records` | Authenticated add records view |
| `/dashboard/disputes` | Authenticated disputes view |
| `/dashboard/ledger` | Authenticated ledger view |
| `/dashboard` | Authenticated dashboard view |
| `/dashboard/promises` | Authenticated promises view |
| `/dashboard/queue` | Authenticated queue view |
| `/dashboard/settlement` | Authenticated settlement view |
| `/login` | Staff credentials and password change |
| `/` | Public introduction |
| `/receipts/verify` | Code lookup returns evidence type and fingerprint; no account required |
| `/retailer` | Private Bangla bill, proposal, consent and dispute |

Local release candidate `41d235e78a50e4b0b7fdf1aa24881c731a21701a`.

## RC2 acceptance journeys

| Actor and visible control | Method and authority | Committed effect and recovery | Evidence |
|---|---|---|---|
| Retailer opens private bills | Preview GET and single-use POST, shop-bound link | Preview discloses no balance. Reused links offer recovery. The private page displays original amount, allocations and remainder. | Browser film, route matrix and retailer link tests |
| Staff enters cash for an invoice | POST cash, operator and tenant scoped key | An unmatched declaration survives a lost response. Retrying repeats the original ID. A new intentional declaration has a distinct ID. | Browser film, rehearsal JSON, offline cash tests |
| Owner confirms cash | POST cash/confirm, admin session and CSRF | One qualifying payment and one payment reference. Refresh reads the allocated amount. | Browser film and PostgreSQL tests |
| Owner adjudicates historical bKash | POST payments/history, admin session and CSRF | Owner evidence, transaction identity and tenant are checked. An immutable decision and a separate adjustment preserve the original payment. Duplicate decisions cannot allocate twice. A reversal returns the case to review. | rc2-upgrade.test.ts and history rehearsal |
| Owner reverses and partially reallocates | POST payments/reverse, admin session and CSRF | Original receipt shows reversal. One supported follow-up can recognize part of the reversed amount. A later hold survives retries. | Direct transaction and concurrent replay in rc2-upgrade.test.ts |
| Owner corrects contact | PATCH shops, tenant-scoped owner session | Stale previous number conflicts. A change revokes old access and capacity invitations. The database records the actor and reason. | Source trace and PostgreSQL contact reassignment test |
| Retailer declines collection | POST retailer agreement, authenticated shop | Stores an invoice hold, hides collection prompts and blocks the tested staff action. The queue names the hold. | Film, queue screenshot, rehearsal JSON |
| Inviting and receiving retailers | POST private capacity commands | Both parties must be private to link. A shared group cannot invite a third, and contact reassignment invalidates issued invitations. | PostgreSQL case, rc2-upgrade.test.ts |
| Staff requests a provider payment | Controlled bKash adapter | Uncertain operational payment identity requires verification. Confirmed funds on a held invoice enter reconciliation. | Handler tests and source trace. Commercial connectivity requires owner authorization. |
| Public visitor checks reference | GET receipt page or API | Rate-limited lookup displays commitment, allocation or reversal as applicable. | Browser proof of commitment and payment, source inspection of rate limiting |

Remaining engineering checks include versioned invoice face-value adjustments, queue assignment and closure, delivery-correction races, and complete keyboard, screen-reader and focus testing across all routes.
