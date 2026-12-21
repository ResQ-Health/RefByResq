import jwt from 'jsonwebtoken';
import { User } from '../models/User.js';
import { DeviceSession } from '../models/DeviceSession.js';
import { getFirebaseAdmin } from '../config/firebaseAdmin.js';
import { getJwtSecret } from '../config/security.js';

export const protect = async (req, res, next) => {
  let token;

  if (req.headers.authorization && req.headers.authorization.startsWith('Bearer')) {
    token = req.headers.authorization.split(' ')[1];
  }

  if (!token) {
    return res.status(401).json({ success: false, message: 'Not authorized, no token provided' });
  }

  try {
    const jwtSecret = getJwtSecret();

    // First attempt custom JWT verification
    try {
      const decoded = jwt.verify(token, jwtSecret);
      if (decoded.sid) {
        const session = await DeviceSession.findOne({ id: decoded.sid }).lean().catch(() => null);
        if (session && session.revokedAt) {
          return res.status(401).json({ success: false, message: 'Session has been signed out.' });
        }
        if (session && Date.now() - new Date(session.lastSeenAt).getTime() > 5 * 60 * 1000) {
          void DeviceSession.updateOne({ id: decoded.sid }, { $set: { lastSeenAt: new Date() } }).catch(() => {});
        }
        req.sessionId = decoded.sid;
      }

      req.user = await User.findOne({ email: decoded.email }).select('-password');
      if (req.user) {
        if (req.user.user_type && req.user.user_type !== 'Clinician') {
          return res.status(403).json({
            success: false,
            message: 'Access denied. This portal is exclusively for Clinicians.',
          });
        }
        return next();
      }
    } catch (_) {}

    // Fallback: Check if token is Firebase ID Token
    const admin = getFirebaseAdmin();
    if (admin && admin.apps?.length > 0) {
      const decodedFirebase = await admin.auth().verifyIdToken(token);
      req.user = await User.findOne({ email: decodedFirebase.email }).select('-password');
      if (req.user && req.user.user_type && req.user.user_type !== 'Clinician') {
        return res.status(403).json({
          success: false,
          message: 'Access denied. This portal is exclusively for Clinicians.',
        });
      }
      if (!req.user) {
        req.user = {
          email: decodedFirebase.email,
          fullname: decodedFirebase.name || '',
          user_type: 'Clinician',
          isVerified: true,
        };
      }
      return next();
    }

    return res.status(401).json({ success: false, message: 'Invalid authentication token' });
  } catch (error) {
    console.error('Auth middleware error:', error);
    return res.status(401).json({ success: false, message: 'Token verification failed' });
  }
};
