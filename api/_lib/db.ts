import postgres from 'postgres';
import { env } from './env.js';
let sql: postgres.Sql | undefined;
// Serverless: one connection per instance, through Supabase's transaction pooler (no prepared statements).
export const db = () => (sql ??= postgres(env.DATABASE_URL, { ssl: /@(localhost|127\.0\.0\.1)[:/]/.test(env.DATABASE_URL) ? false : 'require', max: 5, prepare: false, idle_timeout: 20, connect_timeout: 10 }));
