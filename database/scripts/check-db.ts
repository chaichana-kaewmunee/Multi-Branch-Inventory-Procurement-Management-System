import postgres from 'postgres';

const sql = postgres('postgresql://stockflow:stockflow@localhost:15432/stockflow');
const r = await sql`select current_database() as db, current_user as u`;
console.log(r);
await sql.end();
