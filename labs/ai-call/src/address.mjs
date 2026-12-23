import dgram from "node:dgram";
/** The address this PC uses to reach the network, or null. Nothing is sent: a
 *  UDP "connect" only picks the network card, so virtual cards are not chosen. */
export const lanAddress = () => process.env.LAN_IP ? Promise.resolve(process.env.LAN_IP) : new Promise((ok) => { const s = dgram.createSocket("udp4"); s.on("error", () => ok(null)); s.connect(9, "192.0.2.1", (e) => { ok(e ? null : s.address().address); s.close(); }); });
