// Optional preload for a single-client rehearsal on a dedicated local database.
const {appendFileSync}=require("node:fs");
const {Socket}=require("node:net");
const database=new URL(process.env.DATABASE_URL);
const output=process.env.DUEMATE_PROFILE_FILE;
if(!output || !["127.0.0.1","localhost","[::1]"].includes(database.hostname) || !database.pathname.endsWith("_demo"))
  throw Error("Profiling requires a dedicated local demo database and a private output file");
// Count simple queries and extended-protocol Execute messages on this loopback PostgreSQL port.
// This also covers the driver bundled inside the production server.
const write=Socket.prototype.write;
Socket.prototype.write=function(chunk,...args){
  if(this.remotePort===Number(database.port||5432) && Buffer.isBuffer(chunk) &&
      (chunk[0]===81 || chunk[0]===69) && chunk.length>=5 && chunk.readInt32BE(1)===chunk.length-1)
    appendFileSync(output,"1");
  return write.call(this,chunk,...args);
};
