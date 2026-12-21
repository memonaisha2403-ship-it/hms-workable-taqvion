# Auth testing notes
- Cookies: httpOnly access_token (30 min) + refresh_token (12 h), secure, SameSite=None.
- Brute force: 5 failed attempts per ip+hospital+email => 15 min lock (429).
- MFA: optional per user (email OTP via Emergent managed email). Toggle in My Work or Staff table.
- Session revoked (session_version bump) on password change / role change / deactivation.
- Check users: mongosh test_database --eval 'db.users.find({}, {email:1, role:1, tenant_id:1})'
