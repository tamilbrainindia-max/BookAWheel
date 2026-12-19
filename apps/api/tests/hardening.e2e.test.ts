import { before, describe, it } from 'node:test';
import assert from 'node:assert/strict';

const API = process.env.TEST_API_URL || 'http://localhost:4500';

async function api<T = any>(
  path: string,
  token: string | null,
  body?: unknown,
  ip?: string
): Promise<{ status: number; data: T }> {
  const res = await fetch(`${API}/api/v1${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(ip ? { 'X-Forwarded-For': ip } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, data: (await res.json().catch(() => ({}))) as T };
}

const randomPhone = () => `7${Math.floor(1e8 + Math.random() * 9e8)}`;
const register = (phone: string, pin: string, role = 'CUSTOMER') =>
  api('/auth/register', null, { name: 'Hardening Test', phone, pin, role });

describe('Account and money hardening', () => {
  let adminToken = '';

  before(async () => {
    const res = await api('/auth/login', null, {
      phone: '9999999999',
      pin: process.env.TEST_ADMIN_PIN || '1234',
    });
    assert.equal(res.status, 200, 'Admin login is needed for these tests (set TEST_ADMIN_PIN)');
    adminToken = res.data.token;
  });

  it('refuses easy PINs at sign-up and on admin PIN reset', async () => {
    for (const pin of ['1234', '4321', '0000', '123456']) {
      assert.equal((await register(randomPhone(), pin)).status, 400, `PIN ${pin} must be refused`);
    }
    const phone = randomPhone();
    assert.equal((await register(phone, '4821')).status, 201);
    const reset = await api('/admin/users/reset-pin-by-phone', adminToken, { phone, newPin: '1111' });
    assert.equal(reset.status, 400);
  });

  it('locks an account after 8 wrong PINs, even from different IPs and in parallel', async () => {
    const phone = randomPhone();
    await register(phone, '4821');
    const guesses = await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        api('/auth/login', null, { phone, pin: String(5000 + i) }, `10.20.0.${i + 1}`)
      )
    );
    assert.equal(guesses.filter((g) => g.status === 401).length, 8);
    assert.equal(guesses.filter((g) => g.status === 429).length, 12);

    const correctPin = await api('/auth/login', null, { phone, pin: '4821' }, '10.20.1.1');
    assert.equal(correctPin.status, 429, 'A locked account must refuse even the correct PIN');

    // Support can unlock a genuine user by resetting the PIN
    const reset = await api('/admin/users/reset-pin-by-phone', adminToken, { phone, newPin: '7395' });
    assert.equal(reset.status, 200);
    assert.equal((await api('/auth/login', null, { phone, pin: '7395' }, '10.20.1.2')).status, 200);
  });

  it('clears the wrong-PIN count after a correct sign-in', async () => {
    const phone = randomPhone();
    await register(phone, '4821');
    for (let round = 0; round < 2; round += 1) {
      for (let i = 0; i < 6; i += 1) {
        await api('/auth/login', null, { phone, pin: '9090' }, `10.21.${round}.${i + 1}`);
      }
      const good = await api('/auth/login', null, { phone, pin: '4821' }, `10.21.${round}.99`);
      assert.equal(good.status, 200);
    }
  });

  it('refuses to collect more commission than a driver owes', async () => {
    const driver = await register(randomPhone(), '4821', 'DRIVER');
    const res = await api(`/admin/drivers/${driver.data.user.id}/collect-commission`, adminToken, {
      amount: 500,
    });
    assert.equal(res.status, 400);
  });
});
