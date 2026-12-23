import postgres from 'postgres';
import { env } from './env.js';
let sql: postgres.Sql | undefined;
// Serverless: one connection per instance, through Supabase's transaction pooler (no prepared statements).
export const db = () => (sql ??= postgres(env.DATABASE_URL, { max: 1, prepare: false, idle_timeout: 5, connect_timeout: 10 }));
