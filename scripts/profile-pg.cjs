// Optional preload for a single-client rehearsal on a dedicated local database.
const {appendFileSync}=require("node:fs");
const pg=require("pg");
const database=new URL(process.env.DATABASE_URL);
const output=process.env.DUEMATE_PROFILE_FILE;
if(!output || !["127.0.0.1","localhost","[::1]"].includes(database.hostname) || !database.pathname.endsWith("_demo"))
  throw Error("Profiling requires a dedicated local demo database and a private output file");
const query=pg.Client.prototype.query;
pg.Client.prototype.query=function(...args){
  appendFileSync(output,"1");
  return query.apply(this,args);
};
