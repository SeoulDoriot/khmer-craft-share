import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import User from '../../models/User';
import { createApp } from '../../src/app';
import { hashPassword } from '../../src/utils/password';
import { sendVerificationEmail } from '../../src/utils/email';

/**
 * Registration deliberately refuses to create an account when no mail
 * provider is configured (see email-verification.spec.ts), and the test
 * process has no SMTP settings. Mocking the module is what gives these tests
 * a working provider; without it every register call here answers 503.
 */
vi.mock('../../src/utils/email', () => ({
  assertEmailConfigured: vi.fn(),
  sendVerificationEmail: vi.fn(),
  sendPasswordResetEmail: vi.fn(),
}));

/** The code the mocked provider was last asked to deliver. */
const deliveredCode = () => vi.mocked(sendVerificationEmail).mock.calls.at(-1)![1];

const app = createApp();
const strongPassword = 'CraftPass123';
let mongo: MongoMemoryServer;

beforeAll(async () => {
  process.env.JWT_SECRET = 'test-secret-with-enough-entropy-for-tests';
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
});

beforeEach(async () => {
  await mongoose.connection.db!.dropDatabase();
  vi.clearAllMocks();
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongo.stop();
});

const registerBuyer = (email = 'buyer@khmercraft.test') =>
  request(app).post('/auth/register').send({
    name: 'Sophea Chan',
    email,
    password: strongPassword,
    confirmPassword: strongPassword,
    phone: '012345678',
  });

/**
 * Register and then clear the email gate, which login and every guarded
 * route check. Returns the verified address.
 */
const registerVerifiedBuyer = async (email = 'buyer@khmercraft.test') => {
  await registerBuyer(email).expect(201);
  await request(app)
    .post('/auth/verify-email')
    .send({ email, code: deliveredCode() })
    .expect(200);
  return email;
};

describe('buyer authentication', () => {
  it('registers a buyer without a session and never exposes the password hash', async () => {
    // Registering no longer signs anyone in: the session is issued by
    // /auth/verify-email, once the emailed code has been entered.
    const response = await registerBuyer();

    expect(response.status).toBe(201);
    expect(response.headers['set-cookie']).toBeUndefined();
    expect(response.body.email).toBe('buyer@khmercraft.test');
    expect(response.body.user).toBeUndefined();

    const verified = await request(app)
      .post('/auth/verify-email')
      .send({ email: 'buyer@khmercraft.test', code: deliveredCode() });

    expect(verified.status).toBe(200);
    expect(verified.headers['set-cookie']?.[0]).toContain('HttpOnly');
    expect(verified.body.user).toMatchObject({
      name: 'Sophea Chan',
      email: 'buyer@khmercraft.test',
      role: 'BUYER',
      status: 'ACTIVE',
    });
    expect(verified.body.user.password_hash).toBeUndefined();
  });

  it('rejects a duplicate email regardless of casing', async () => {
    await registerVerifiedBuyer();
    const response = await registerBuyer('BUYER@KHMERCRAFT.TEST');

    expect(response.status).toBe(409);
    expect(response.body.error.code).toBe('EMAIL_IN_USE');
  });

  it('logs in a buyer with the correct password', async () => {
    await registerVerifiedBuyer();
    const response = await request(app).post('/auth/login').send({
      email: 'buyer@khmercraft.test',
      password: strongPassword,
      expectedRole: 'BUYER',
    });

    expect(response.status).toBe(200);
    expect(response.body.user.role).toBe('BUYER');
    expect(response.headers['set-cookie']?.[0]).toContain(
      'khmercraft_access=',
    );
  });

  it('rejects a wrong password without revealing which credential failed', async () => {
    await registerVerifiedBuyer();
    const response = await request(app).post('/auth/login').send({
      email: 'buyer@khmercraft.test',
      password: 'WrongPassword123',
      expectedRole: 'BUYER',
    });

    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe('INVALID_CREDENTIALS');
  });

  it('creates a reset request without exposing whether an account exists', async () => {
    await registerVerifiedBuyer();
    const known = await request(app)
      .post('/auth/forgot-password')
      .send({ email: 'buyer@khmercraft.test' });
    const unknown = await request(app)
      .post('/auth/forgot-password')
      .send({ email: 'missing@khmercraft.test' });

    expect(known.status).toBe(200);
    expect(unknown.status).toBe(200);
    expect(known.body.message).toBe(unknown.body.message);
    expect(known.body.resetToken).toHaveLength(64);
    expect(unknown.body.resetToken).toBeUndefined();
  });

  it('resets the password and makes the token single-use', async () => {
    await registerVerifiedBuyer();
    const forgot = await request(app)
      .post('/auth/forgot-password')
      .send({ email: 'buyer@khmercraft.test' });
    const payload = {
      token: forgot.body.resetToken,
      password: 'NewCraftPass456',
      confirmPassword: 'NewCraftPass456',
    };

    const reset = await request(app).post('/auth/reset-password').send(payload);
    const reuse = await request(app).post('/auth/reset-password').send(payload);
    const login = await request(app).post('/auth/login').send({
      email: 'buyer@khmercraft.test',
      password: 'NewCraftPass456',
      expectedRole: 'BUYER',
    });

    expect(reset.status).toBe(200);
    expect(reuse.status).toBe(400);
    expect(login.status).toBe(200);
  });

  it('protects the change-password route and permits an authenticated buyer', async () => {
    const unauthenticated = await request(app)
      .patch('/auth/change-password')
      .send({
        currentPassword: strongPassword,
        newPassword: 'AnotherPass789',
        confirmPassword: 'AnotherPass789',
      });

    const agent = request.agent(app);
    await agent.post('/auth/register').send({
      name: 'Sophea Chan',
      email: 'protected@khmercraft.test',
      password: strongPassword,
      confirmPassword: strongPassword,
    });
    // The session cookie now arrives from verify-email, not from register.
    await agent
      .post('/auth/verify-email')
      .send({ email: 'protected@khmercraft.test', code: deliveredCode() })
      .expect(200);
    const authenticated = await agent.patch('/auth/change-password').send({
      currentPassword: strongPassword,
      newPassword: 'AnotherPass789',
      confirmPassword: 'AnotherPass789',
    });

    expect(unauthenticated.status).toBe(401);
    expect(authenticated.status).toBe(200);
  });
});

describe('admin authentication', () => {
  it('allows an admin login and rejects a buyer on the admin entry point', async () => {
    await User.create({
      name: 'KhmerCraft Admin',
      email: 'admin@khmercraft.test',
      password_hash: await hashPassword(strongPassword),
      role: 'ADMIN',
      status: 'ACTIVE',
      // Login refuses an unverified address whenever a mail provider exists,
      // and this file mocks one. Both seed scripts set this for the same
      // reason — an account made directly in the database still has to pass
      // the same gate a registered one does.
      email_verified: true,
    });
    await registerVerifiedBuyer();

    const admin = await request(app).post('/auth/login').send({
      email: 'admin@khmercraft.test',
      password: strongPassword,
      expectedRole: 'ADMIN',
    });
    const buyer = await request(app).post('/auth/login').send({
      email: 'buyer@khmercraft.test',
      password: strongPassword,
      expectedRole: 'ADMIN',
    });

    expect(admin.status).toBe(200);
    expect(admin.body.user.role).toBe('ADMIN');
    expect(buyer.status).toBe(401);
  });
});
