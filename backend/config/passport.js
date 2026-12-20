const passport = require('passport');
const GoogleStrategy = require('passport-google-oauth20').Strategy;
const { User } = require('../models');
const jwt = require('jsonwebtoken');

// Finds or creates the user for a Google profile. Shared by the website's OAuth
// flow (Passport) and the Android app's native sign-in (routes/auth.js).
// Calls done(error) / done(null, false, { message }) / done(null, user).
const googleVerify = async (accessToken, refreshToken, profile, done) => {
  try {
    const email = profile.emails?.[0]?.value || '';
    const displayName = profile.displayName || '';
    const names = displayName.split(/\s+/).filter(Boolean);
    const firstName = profile.name?.givenName || names[0] || email.split('@')[0] || 'User';
    const lastName = profile.name?.familyName || names.slice(1).join(' ') || '(unknown)';
    const avatar = profile.photos?.[0]?.value;

    if (!profile.name?.givenName || !profile.name?.familyName) {
      console.warn('Google profile missing givenName/familyName — using fallback for name fields', { email, displayName });
    }

    // Check if user already exists
    let user = await User.findOne({ email: email.toLowerCase() });

    if (user) {
      // Update existing user info
      user.firstName = firstName;
      user.lastName = lastName;
      if (avatar) user.avatar = avatar;
      user.lastLogin = new Date();
      await user.save();

      return done(null, user);
    }

    // Enforce platform policy: only navgurukul emails allowed
    if (!email.toLowerCase().endsWith('@navgurukul.org')) {
      return done(null, false, { message: 'Only @navgurukul.org emails are allowed to register on this platform.' });
    }

    // Determine role and activation: default to student (auto-active).
    // Elevated roles (coordinator, campus_poc, manager) must be granted by a manager via approval endpoint.
    let role = 'student';
    let isActive = true;
    let needsApproval = false;

    // Manager account (pre-configured) remains active
    if (email.toLowerCase() === process.env.MANAGER_EMAIL?.toLowerCase()) {
      role = 'manager';
      isActive = true;
      needsApproval = false;
    }

    // Create new user
    const newUser = new User({
      email: email.toLowerCase(),
      firstName,
      lastName,
      avatar,
      role,
      isActive,
      lastLogin: new Date(),
      // Set a default password (they'll use Google Auth)
      password: Math.random().toString(36).substring(2, 15),
      // Mark as Google Auth user
      googleId: profile.id,
      authProvider: 'google'
    });

    await newUser.save();

    // If needs approval, create notification for manager
    if (needsApproval) {
      const Notification = require('../models/Notification');
      const manager = await User.findOne({
        email: process.env.MANAGER_EMAIL?.toLowerCase(),
        role: 'manager'
      });

      if (manager) {
        await Notification.create({
          recipient: manager._id,
          type: 'user_approval_required',
          title: 'New User Registration Requires Approval',
          message: `${firstName} ${lastName} (${email}) has registered and needs role approval.`,
          data: {
            userId: newUser._id,
            userEmail: email,
            userName: `${firstName} ${lastName}`,
            requestedRole: role
          }
        });
      }
    }

    return done(null, { ...newUser.toObject(), needsApproval });
  } catch (error) {
    console.error('Google OAuth Error:', error);
    return done(error, null);
  }
};

// Promise form of googleVerify: resolves to { user, info }.
const resolveGoogleUser = (profile) => new Promise((resolve, reject) => {
  googleVerify(null, null, profile, (error, user, info) => {
    if (error) return reject(error);
    return resolve({ user, info });
  });
});

// Google OAuth Strategy
if (process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET) {
  passport.use(new GoogleStrategy({
    clientID: process.env.GOOGLE_CLIENT_ID,
    clientSecret: process.env.GOOGLE_CLIENT_SECRET,
    callbackURL: process.env.GOOGLE_REDIRECT_URI || "/api/auth/google/callback"
  }, googleVerify));
} else {
  console.error('CRITICAL: Google OAuth credentials missing in environment variables!');
  console.error('Google OAuth login will not be available.');
}

// Serialize user for session
passport.serializeUser((user, done) => {
  done(null, user._id);
});

// Deserialize user from session
passport.deserializeUser(async (id, done) => {
  try {
    const user = await User.findById(id);
    done(null, user);
  } catch (error) {
    done(error, null);
  }
});

module.exports = passport;
module.exports.resolveGoogleUser = resolveGoogleUser;