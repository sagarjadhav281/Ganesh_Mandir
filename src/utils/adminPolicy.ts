import identity from '../../admin-identity.json';

export const ADMIN_IDENTITY = identity;
export function isApprovedAdmin(identity: {
  uid: string; provider?: string; emailVerified?: boolean; disabled?: boolean; authTime?: number;
}, nowSeconds = Date.now() / 1000): boolean {
  return identity.uid === ADMIN_IDENTITY.uid && identity.provider === 'password' &&
    identity.emailVerified === true && identity.disabled !== true &&
    Number.isFinite(identity.authTime) && identity.authTime! <= nowSeconds + 30 &&
    nowSeconds - identity.authTime! < ADMIN_IDENTITY.sessionMaxAgeSeconds;
}


