import request from 'supertest';
import { app } from '../../src/app.js';
import { closeDbConnection } from '../../src/db/index.js';

async function run(): Promise<void> {
  const results: Array<{ step: string; expected: string; actual: string; pass: boolean }> = [];

  const check = (step: string, expected: string, actual: string, pass: boolean) => {
    results.push({ step, expected, actual, pass });
    console.log(`${pass ? 'PASS' : 'FAIL'} | ${step} | expected=${expected} | actual=${actual}`);
  };

  // 1. Bad login (BB-03)
  const bad = await request(app)
    .post('/api/v1/auth/login')
    .send({ email: 'owner@apextraders.demo', password: 'WrongPassword' });
  check('BB-03 Bad login', '401 INVALID_CREDENTIALS', `${bad.status} ${bad.body.error?.code}`, bad.status === 401 && bad.body.error?.code === 'INVALID_CREDENTIALS');

  // 2. Missing token on protected endpoint
  const noTok = await request(app).get('/api/v1/auth/me');
  check('Missing token /me', '401 MISSING_TOKEN', `${noTok.status} ${noTok.body.error?.code}`, noTok.status === 401 && noTok.body.error?.code === 'MISSING_TOKEN');

  // 3. Valid login Tenant A
  const loginA = await request(app)
    .post('/api/v1/auth/login')
    .send({ email: 'owner@apextraders.demo', password: 'DemoPass@123' });
  const tokenA = loginA.body.data?.accessToken as string | undefined;
  check('Login Tenant A', '200 + accessToken', `${loginA.status} role=${loginA.body.data?.user?.role}`, loginA.status === 200 && Boolean(tokenA));

  // 4. GET /me with valid token
  const meA = await request(app).get('/api/v1/auth/me').set('Authorization', `Bearer ${tokenA}`);
  check('GET /me (valid)', '200 Arif Rahman', `${meA.status} ${meA.body.data?.fullName}`, meA.status === 200 && meA.body.data?.fullName === 'Arif Rahman');

  // 5. Cross-tenant header spoofing (BB-13)
  const spoof = await request(app)
    .get('/api/v1/products')
    .set('Authorization', `Bearer ${tokenA}`)
    .set('x-organization-id', '00000000-0000-0000-0000-000000000000');
  check('BB-13 Cross-tenant spoof', '403 TENANT_MISMATCH', `${spoof.status} ${spoof.body.error?.code}`, spoof.status === 403 && spoof.body.error?.code === 'TENANT_MISMATCH');

  // 6. FIFO vs WAC Valuation (BB-10 seeded sample: 100@100 + 100@120 = 22000)
  const val = await request(app)
    .get('/api/v1/finance/valuation')
    .set('Authorization', `Bearer ${tokenA}`);
  const summary = val.body.data?.summary;
  check(
    'BB-10 Valuation (FIFO/WAC)',
    '200 fifo=22000.00 wac=22000.00',
    `${val.status} fifo=${summary?.totalFifoValuation} wac=${summary?.totalWacValuation}`,
    val.status === 200 && summary?.totalFifoValuation === '22000.00' && summary?.totalWacValuation === '22000.00',
  );

  // 7. Logout (revoke session in Supabase)
  const out = await request(app).post('/api/v1/auth/logout').set('Authorization', `Bearer ${tokenA}`);
  check('Logout', '200', `${out.status}`, out.status === 200);

  // 8. GET /me after logout MUST be rejected
  const afterOut = await request(app).get('/api/v1/auth/me').set('Authorization', `Bearer ${tokenA}`);
  check('GET /me after logout', '401 SESSION_INVALID', `${afterOut.status} ${afterOut.body.error?.code}`, afterOut.status === 401 && afterOut.body.error?.code === 'SESSION_INVALID');

  const failed = results.filter((r) => !r.pass).length;
  console.log(`\nSummary: ${results.length - failed}/${results.length} passed`);
  await closeDbConnection();
  process.exit(failed > 0 ? 1 : 0);
}

run().catch(async (err) => {
  console.error(err);
  await closeDbConnection();
  process.exit(1);
});
