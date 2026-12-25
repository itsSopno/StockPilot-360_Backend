import 'dotenv/config';
import { defineConfig } from 'drizzle-kit';

const migrationUrl = process.env.DIRECT_DATABASE_URL ?? process.env.DATABASE_URL;

if (!migrationUrl) {
  throw new Error('DIRECT_DATABASE_URL or DATABASE_URL must be set to run Drizzle Kit.');
}

export default defineConfig({
  schema: './src/db/schema/index.ts',
  out: './drizzle',
  dialect: 'postgresql',
  schemaFilter: ['stockpilot'],
  dbCredentials: {
    url: migrationUrl,
  },
  verbose: true,
  strict: true,
});
