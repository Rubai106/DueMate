# Workflow and route matrix

The table traces the release source. Each row names its entry point, access check, domain call and principal data family. A route with a direct handler test has handler-level evidence only. The specific journeys observed in Chromium and PostgreSQL are in the release register.

| Request | UI or caller | Access boundary | Domain calls in handler | Data family | Verification |
|---|---|---|---|---|---|
| GET `/api/admin/preflight` | Administration | requireAdmin | runPreflight | maintenance_runs, calls, browser_negotiations; preflight reads | Handler tested · preflight-0150.test.ts |
| POST `/api/admin/retention/run` | Administration | requireAdmin | runRetentionCleanup | maintenance_runs, calls, browser_negotiations; preflight reads | Handler tested · retention-0122.test.ts |
| POST `/api/auth/change-password` | login/page.tsx | session or login | getSessionUser, getUserById, setUserPassword | users, sessions, login_attempts | Handler tested · auth.test.ts |
| GET/POST `/api/auth/demo` | login/page.tsx | session or login | demoEntryAvailable, getUserByUsername, createSession | users, sessions, login_attempts | Handler tested · demo-entry-disclosure-0121.test.ts |
| POST `/api/auth/login` | login/page.tsx | session or login | isLoginLocked, getUserByUsername, recordLoginFailure, resetLoginFailures, createSession | users, sessions, login_attempts | Browser journey · rehearsal.json |
| POST `/api/auth/logout` | PolicyPanel.tsx, StaffBar.tsx | session or login | deleteSession | users, sessions, login_attempts | Handler tested · auth.test.ts |
| GET `/api/auth/me` | PolicyPanel.tsx, StaffBar.tsx | session or login | getMePayload | users, sessions, login_attempts | Handler tested · auth.test.ts |
| GET `/api/auth/status` | Login and account | session or login | getMePayload | users, sessions, login_attempts | Implemented; source trace |
| POST `/api/call/asr` | LiveCall.tsx | requireStaffUser, requireAiRateLimit | listInvoices, canPhoneCall, groqTranscribe | browser_negotiations, calls, shop_permissions, promises, agreement_evidence | Handler tested · asr-gate.test.ts |
| GET `/api/call/audio` | Call Queue | staff or provider transport | readFile | browser_negotiations, calls, shop_permissions, promises, agreement_evidence | Handler tested · security.test.ts |
| POST/GET `/api/call/media-twiml` | Call Queue | staff or provider transport | getCallBySid | browser_negotiations, calls, shop_permissions, promises, agreement_evidence | Frozen transport / no cellular proof |
| POST `/api/call/outbound` | PhoneCallButton.tsx | requireStaffUser | requestPhoneCall | browser_negotiations, calls, shop_permissions, promises, agreement_evidence | Frozen transport / no cellular proof |
| POST `/api/call/respond` | LiveCall.tsx | requireStaffUser, requireAiRateLimit | browserTurn | browser_negotiations, calls, shop_permissions, promises, agreement_evidence | Browser journey · rehearsal.json |
| POST `/api/call/status` | Call Queue | staff or provider transport | applyCallStatusUpdate | browser_negotiations, calls, shop_permissions, promises, agreement_evidence | Frozen transport / no cellular proof |
| POST `/api/call/tts` | LiveCall.tsx | requireStaff, requireAiRateLimit | synthesizeSpeechFile, readFile | browser_negotiations, calls, shop_permissions, promises, agreement_evidence | Handler tested · phase3.test.ts |
| POST `/api/call/twiml` | Call Queue | staff or provider transport | getCallBySid, updateCallStatus, synthesizeSpeechFile, getCallHistory, appendCallTurn | browser_negotiations, calls, shop_permissions, promises, agreement_evidence | Frozen transport / no cellular proof |
| GET `/api/calls/auto/recent` | AutoCallLive.tsx | requireStaffUser | getAutoCallSettings, selectAutoCallCandidates, listInvoices, listShops, listRecentCalls | calls, auto_call_settings | Handler tested · auto-call.test.ts |
| GET/POST `/api/calls/auto/settings` | AutoCallLive.tsx | requireStaff, requireAdmin | getSessionUser, getAutoCallSettings, saveAutoCallSettings | calls, auto_call_settings | Handler tested · auto-call-per-distributor-01117.test.ts |
| GET/POST `/api/calls/auto/tick` | AutoCallLive.tsx | requireStaffUser | tickAuth, previewAutoCallTick, runAutoCallTick | calls, auto_call_settings | Frozen transport / no cellular proof |
| GET `/api/calls` | Call Queue / automation | requireStaffUser | listInvoices, listCallsForInvoice | calls, auto_call_settings | Handler tested · tenant-isolation-01116-routes.test.ts |
| POST/GET `/api/deliveries/[id]/photo` | Promises / delivery evidence | requireStaffUser | getPool, ownDelivery, withTx | deliveries, delivery_decisions, delivery_photos, promises, instalment_plans, invoices | Handler tested · delivery-evidence-0150.test.ts |
| POST `/api/deliveries/confirm` | PromisePanel.tsx | requireStaffUser | confirmDeliveryCommand | deliveries, delivery_decisions, delivery_photos, promises, instalment_plans, invoices | Handler tested · delivery-autoshift.test.ts |
| POST `/api/disputes/resolve` | CallPanel.tsx, DisputeResolveCard.tsx | requireStaffUser | tenantInvoice, resolveDispute | disputes, invoices, promises | Handler tested · calls.test.ts |
| POST `/api/disputes` | CallPanel.tsx, LiveCall.tsx | requireStaffUser | tenantInvoice, openDispute | disputes, invoices, promises | Handler tested · security.test.ts |
| POST `/api/escalations/assign` | PolicyPanel.tsx | requireStaffUser | listEscalations, resolveAssignee, assignEscalation | escalations, users | Handler tested · escalations-assign.test.ts |
| POST `/api/escalations` | PolicyPanel.tsx | requireStaffUser | listInvoices, resolveAssignee, createEscalation | escalations, users | Handler tested · escalations-assign.test.ts |
| GET `/api/health` | Health check | public | Route response | provider health summary | Handler tested · review-01116-tick-health.test.ts |
| POST `/api/import/confirm` | ImportPanel.tsx | requireStaffUser | confirmImportAtomic | OCR drafts; confirmed import writes shops and invoices | Handler tested · phone-warning-0140.test.ts |
| POST `/api/import/ocr` | ImportPanel.tsx | requireStaffUser | writeFile, runTesseract, unlink, listShops | OCR drafts; confirmed import writes shops and invoices | Handler tested · ocr-hardening-0170.test.ts |
| GET/POST `/api/invoices` | AddForms.tsx | requireStaffUser | listInvoices, listShops, createInvoice | shops, invoices | Handler tested · security.test.ts |
| POST/GET `/api/payments/bkash/callback` | Settlement | staff or owner; provider callback on return | listInvoices, invoiceLabel, parsePostPaymentId, loadAttempt, verifyBkashAttempt | payments, payment_attempts, reconciliation items, invoices, receipts | Controlled provider tests · no commercial posting |
| POST `/api/payments/bkash/reconcile` | BkashReconciliationPanel.tsx | requireAdminUser | listInvoices, getPaymentAttempt, invoiceIsMine, verifyBkashAttempt, getPaymentReconciliation | payments, payment_attempts, reconciliation items, invoices, receipts | Controlled provider tests · no commercial posting |
| GET `/api/payments/bkash/status` | Settlement | requireStaffUser | getPaymentAttempt, listInvoices | payments, payment_attempts, reconciliation items, invoices, receipts | Controlled provider tests · no commercial posting |
| POST `/api/payments/bkash/trx-note` | SettlementBlocks.tsx | requireStaffUser | tenantInvoice, recordBkashTrxNote | payments, payment_attempts, reconciliation items, invoices, receipts | Controlled provider tests · no commercial posting |
| POST `/api/payments/cash/confirm` | SettlementBlocks.tsx | requireAdminUser | confirmCashPaymentAtomic | payments, payment_attempts, reconciliation items, invoices, receipts | Browser journey · rehearsal.json |
| POST `/api/payments/cash` | SettlementBlocks.tsx | requireStaffUser | tenantInvoice, recordCashPaymentAtomic | payments, payment_attempts, reconciliation items, invoices, receipts | Browser journey · rehearsal.json |
| POST `/api/payments/cash/unreferenced` | SettlementBlocks.tsx | requireStaffUser | listShops, recordUnreferencedCashAtomic | payments, payment_attempts, reconciliation items, invoices, receipts | Handler tested · offline-cash.test.ts |
| POST `/api/payments/reverse` | Settlement | requireAdminUser | reverseAllocation | payments, payment_attempts, reconciliation items, invoices, receipts | Implemented; source trace |
| POST `/api/payments/simulate` | Settlement | requireStaffUser | previewSimulation | payments, payment_attempts, reconciliation items, invoices, receipts | Simulated · handler tests |
| POST `/api/permissions` | PolicyPanel.tsx | requireStaffUser | listShops, setPermission | shop_permissions, consent_events | Handler tested · phase2.test.ts |
| POST `/api/promises/close` | PromisePanel.tsx | requireStaffUser | tenantPromise, closePromise | promises, instalment_plans, invoices, receipts, agreement_evidence | Handler tested · phase4.test.ts |
| POST `/api/promises/delay` | Promises | requireStaffUser | tenantPromise, tenantInvoice, getDeliveryById, applyDeliveryShift | promises, instalment_plans, invoices, receipts, agreement_evidence | Handler tested · delivery-autoshift.test.ts |
| GET/POST `/api/promises` | InstalmentPlanLock.tsx, PromisePanel.tsx | requireStaffUser | listPromises, tenantInvoice, getPool, lockPromiseAtomic | promises, instalment_plans, invoices, receipts, agreement_evidence | Browser journey · rehearsal.json |
| GET `/api/receipts/verify` | PromiseProof verifier | public reference | verifyReceipt | receipts, agreement_evidence, promises | Handler tested · phase3.test.ts |
| POST `/api/retailer/agreement` | retailer/AgreementActions.tsx | requireRetailer | retailerAgreement | shop-scoped invoices, permissions, confirmations, proposals, disputes, capacity | Browser journey · rehearsal.json |
| POST `/api/retailer/cap` | retailer/RetailerActions.tsx | requireRetailer | retailerShop, setShopWeeklyCap | shop-scoped invoices, permissions, confirmations, proposals, disputes, capacity | Handler tested · retailer-cap.test.ts |
| POST `/api/retailer/capacity-link` | retailer/CapacityLink.tsx | requireRetailer | capacityMembership | shop-scoped invoices, permissions, confirmations, proposals, disputes, capacity | Implemented; source trace |
| POST `/api/retailer/confirm` | retailer/RetailerActions.tsx | requireRetailer | confirmCurrentBalance | shop-scoped invoices, permissions, confirmations, proposals, disputes, capacity | Browser journey · rehearsal.json |
| POST `/api/retailer/consent` | retailer/RetailerActions.tsx | requireRetailer | setPermission, permissionForShop | shop-scoped invoices, permissions, confirmations, proposals, disputes, capacity | Handler tested · csrf-0190.test.ts |
| POST `/api/retailer/delete-calls` | retailer/RetailerActions.tsx | requireRetailer | scrubCallHistoryForShop | shop-scoped invoices, permissions, confirmations, proposals, disputes, capacity | Handler tested · retention-0122.test.ts |
| POST `/api/retailer/dispute` | retailer/RetailerActions.tsx | requireRetailer | retailerInvoices, openDispute | shop-scoped invoices, permissions, confirmations, proposals, disputes, capacity | Handler tested · phase1.test.ts |
| POST `/api/retailer/links` | RetailerLinkPanel.tsx | requireStaffUser | listShops, mintRetailerLink | shop-scoped invoices, permissions, confirmations, proposals, disputes, capacity | Browser journey · rehearsal.json |
| POST `/api/retailer/payments/bkash/create` | retailer/RetailerActions.tsx | requireRetailer | invoiceById, startBkashCheckout | shop-scoped invoices, permissions, confirmations, proposals, disputes, capacity | Controlled provider tests · no commercial posting |
| GET/POST `/api/shops` | AddForms.tsx | requireStaffUser | listShops, createShop, hasShopWithPhone | shops, businesses, contact_assignments | Handler tested · phone-identity-0170.test.ts |
| GET/POST `/api/shops/rule` | PolicyPanel.tsx | requireStaffUser | listShops, getShopRule, setShopRule | shops, businesses, contact_assignments | Handler tested · shops-rule.test.ts |
| PATCH `/api/users/[id]` | Administration | requireAdminUser | getUserById, setUserActive, deleteSessionsForUser | users, sessions | Handler tested · auth.test.ts |
| GET/POST `/api/users` | admin/AdminPanel.tsx | requireAdminUser | listUsers, getUserByUsername, createUser | users, sessions | Handler tested · auth.test.ts |
| GET/POST `/retailer/link` | Retailer portal | retailer session | peekRetailerLinkToken, consumeRetailerLinkToken, createRetailerSessionToken | shop-scoped invoices, permissions, confirmations, proposals, disputes, capacity | Browser journey · rehearsal.json |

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
