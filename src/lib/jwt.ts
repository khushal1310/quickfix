import { SignJWT, jwtVerify, type JWTPayload } from 'jose';

const JWT_SECRET = process.env.SUPABASE_JWT_SECRET || 'default-jwt-secret-key-change-in-production';

export interface QuickFixJWTPayload extends JWTPayload {
  sub?: string;
  user_metadata?: {
    role: 'customer' | 'provider' | 'admin';
    full_name: string;
    mobile_number: string;
    custom_user_id?: string;
  };
}

export async function signJWT(payload: {
  id: string;
  role: 'customer' | 'provider' | 'admin';
  fullName: string;
  mobileNumber: string;
  custom_user_id?: string;
}) {
  const secretKey = new TextEncoder().encode(JWT_SECRET);
  return new SignJWT({
    aud: 'authenticated',
    role: 'authenticated',
    sub: payload.id,
    user_metadata: {
      role: payload.role,
      full_name: payload.fullName,
      mobile_number: payload.mobileNumber,
      ...(payload.custom_user_id ? { custom_user_id: payload.custom_user_id } : {}),
    },
  })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setIssuedAt()
    .setExpirationTime('30d') // Token lasts 30 days
    .sign(secretKey);
}

export async function verifyJWT(token: string): Promise<QuickFixJWTPayload | null> {
  try {
    const secretKey = new TextEncoder().encode(JWT_SECRET);
    const { payload } = await jwtVerify(token, secretKey, {
      algorithms: ['HS256'],
    });
    return payload as QuickFixJWTPayload;
  } catch {
    return null;
  }
}
