import 'dotenv/config';
import { z } from 'zod';


const envSchema = z.object({
    /**
     * description : it for sever
     */
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().positive().default(5000),
    LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace',]).default('info'),
    APP_NAME: z.string().min(1).default('StockPilot 360 API'),
    CORS_ORIGIN: z.string().min(1).default('http://localhost:3000'),

    /**
     * name : database 
     */

    DATABASE_URL: z.string().url(),
    DIRECT_DATABASE_URL: z.string().url().optional(),

    /**
     * name : jwt and auth
     */

    JWT_ACCESS_SECRET: z.string().min(32, 'Access secret must be at least 32 chasrecter'),
    JWT_REFRESH_SECRET: z.string().min(32, 'Refresh secret must be at least 32 charecters'),
    JWT_ACCESS_EXPIRES_IN: z.string().default('15m'),
    JWT_REFRESH_EXPIRES_IN: z.string().default('7d'),

    /**
     * name : z.coerce.boolean concept
     */

    COOKIE_SECURE: z.enum(['true', 'false']).default('false').transform((value) => value === 'true'),


    /**
     * name : supabase
     */

    SUPABASE_URL: z.string().url().optional(),
    SUPABASE_SERVICE_ROLE_KEY: z.string().min(1).optional(),
    SUPABASE_STORAGE_BUCKET: z.string().min(1).optional(),

    /**
     * name : email 
     */

    SMTP_HOST: z.string().optional(),
    SMTP_PORT: z.coerce.number().int().positive().optional(),
    SMTP_USER: z.string().optional(),
    SMTP_PASS: z.string().optional(),
    EMAIL_FROM: z.string().email().optional(),
});

const parsed = envSchema.safeParse(process.env);
if (!parsed.success) {
    console.error(
        'Invalid envaroment variables:',
        parsed.error.flatten().fieldErrors,
    );
    process.exit(1);
}

export const env = parsed.data;
export type Env = z.infer<typeof envSchema>;