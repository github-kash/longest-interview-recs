// No-op stub. The frontend used to read from Firestore; it now reads from
// public/data/recommendations.json (see src/lib/firestore.ts). This file is
// kept so existing imports/calls in App.tsx don't error.

export const db = null;
export const auth = null;

export async function initFirebase() {
  return { app: null, db: null, auth: null };
}
