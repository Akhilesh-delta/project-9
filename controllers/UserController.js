const { User, Cart, Order, Review, Vendor, Address, PaymentMethod, Notification, Wishlist, SocialAccount, AdminLog } = require('../models');
const { sequelize, Op } = require('../config/database');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const { v4: uuidv4 } = require('uuid');
const nodemailer = require('nodemailer');
const twilio = require('twilio');
const speakeasy = require('speakeasy');
const QRCode = require('qrcode');
const cloudinary = require('../config/cloudinary');
const { setCache, getCache, deleteCache, incrementCounter } = require('../config/redis');
const logger = require('../config/logger');

// Email transporter
const emailTransporter = nodemailer.createTransporter({
  host: process.env.SMTP_HOST,
  port: process.env.SMTP_PORT,
  secure: false,
  auth: {
    user: process.env.SMTP_USER,
    pass: process.env.SMTP_PASSWORD
  }
});

// SMS client
const smsClient = twilio(process.env.TWILIO_ACCOUNT_SID, process.env.TWILIO_AUTH_TOKEN);

class UserController {
  // ========================================
  // AUTHENTICATION METHODS
  // ========================================

  /**
   * User Registration
   * POST /api/v1/auth/register
   */
  async register(req, res) {
    try {
      const {
        email,
        password,
        firstName,
        lastName,
        phone,
        dateOfBirth,
        gender,
        referralCode,
        captchaToken,
        deviceInfo,
        ipAddress,
        userAgent
      } = req.body;

      // Validate required fields
      if (!email || !password) {
        return res.status(400).json({
          success: false,
          error: 'Email and password are required'
        });
      }

      // Validate email format
      const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
      if (!emailRegex.test(email)) {
        return res.status(400).json({
          success: false,
          error: 'Please provide a valid email address'
        });
      }

      // Validate password strength
      if (password.length < 8) {
        return res.status(400).json({
          success: false,
          error: 'Password must be at least 8 characters long'
        });
      }

      // Check if user already exists
      const existingUser = await User.findOne({
        where: { email: email.toLowerCase() }
      });

      if (existingUser) {
        return res.status(409).json({
          success: false,
          error: 'User with this email already exists'
        });
      }

      // Verify CAPTCHA if provided
      if (process.env.NODE_ENV === 'production' && captchaToken) {
        const captchaValid = await this.verifyCaptcha(captchaToken, ipAddress);
        if (!captchaValid) {
          return res.status(400).json({
            success: false,
            error: 'CAPTCHA verification failed'
          });
        }
      }

      // Check referral code if provided
      let referredBy = null;
      if (referralCode) {
        const referrer = await User.findOne({
          where: { referralCode }
        });

        if (referrer) {
          referredBy = referrer.id;
        }
      }

      // Create new user
      const user = await User.create({
        email: email.toLowerCase(),
        password,
        firstName,
        lastName,
        phone,
        dateOfBirth,
        gender,
        referredBy,
        preferences: {
          emailNotifications: true,
          smsNotifications: false,
          pushNotifications: true,
          marketingEmails: false,
          language: 'en',
          currency: 'USD',
          timezone: 'UTC',
          theme: 'light'
        },
        metadata: {
          registrationSource: 'web',
          registrationDate: new Date(),
          deviceInfo,
          ipAddress,
          userAgent,
          referralCode: referralCode || null
        }
      });

      // Generate verification token
      const verificationToken = user.generateEmailVerificationToken();

      // Send verification email
      await this.sendVerificationEmail(user.email, verificationToken, user.firstName);

      // Create default cart
      await Cart.create({ userId: user.id });

      // Send welcome notification
      await Notification.create({
        userId: user.id,
        type: 'welcome',
        title: 'Welcome to Our Platform!',
        message: 'Thank you for joining us. Please verify your email address to get started.',
        data: {
          userId: user.id,
          email: user.email
        }
      });

      // Track registration analytics
      await this.trackUserEvent(user.id, 'user_registered', {
        source: 'web',
        referralCode: referralCode || null,
        deviceInfo,
        ipAddress
      });

      // Log registration
      await AdminLog.create({
        action: 'USER_REGISTERED',
        userId: user.id,
        details: `New user registered: ${user.email}`,
        ipAddress,
        userAgent
      });

      // Generate auth token
      const token = user.generateAuthToken();

      // Cache user data
      await setCache(`user:${user.id}`, user.toJSON(), 3600);

      res.status(201).json({
        success: true,
        message: 'Registration successful! Please check your email for verification.',
        data: {
          user: user.toJSON(),
          token,
          requiresVerification: true
        }
      });

    } catch (error) {
      logger.error('User registration error:', error);
      res.status(500).json({
        success: false,
        error: 'Registration failed. Please try again.'
      });
    }
  }

  /**
   * User Login
   * POST /api/v1/auth/login
   */
  async login(req, res) {
    try {
      const {
        email,
        password,
        rememberMe = false,
        twoFactorCode,
        captchaToken,
        deviceInfo,
        ipAddress,
        userAgent
      } = req.body;

      // Validate required fields
      if (!email || !password) {
        return res.status(400).json({
          success: false,
          error: 'Email and password are required'
        });
      }

      // Verify CAPTCHA if provided (for failed attempts)
      if (captchaToken) {
        const captchaValid = await this.verifyCaptcha(captchaToken, ipAddress);
        if (!captchaValid) {
          return res.status(400).json({
            success: false,
            error: 'CAPTCHA verification failed'
          });
        }
      }

      // Find user by email
      const user = await User.findOne({
        where: { email: email.toLowerCase() },
        include: [{
          model: Cart,
          as: 'cart'
        }]
      });

      if (!user) {
        // Track failed login attempt
        await this.trackFailedLogin(email, ipAddress, userAgent);
        return res.status(401).json({
          success: false,
          error: 'Invalid email or password'
        });
      }

      // Check if account is locked
      if (user.lockedUntil && user.lockedUntil > new Date()) {
        const remainingTime = Math.ceil((user.lockedUntil - new Date()) / (1000 * 60));
        return res.status(423).json({
          success: false,
          error: `Account is temporarily locked. Please try again in ${remainingTime} minutes.`,
          lockoutTime: remainingTime
        });
      }

      // Check if account is active
      if (!user.isActive) {
        return res.status(403).json({
          success: false,
          error: 'Account has been deactivated. Please contact support.'
        });
      }

      // Verify password
      const isPasswordValid = await user.comparePassword(password);

      if (!isPasswordValid) {
        // Track failed login attempt
        await this.trackFailedLogin(email, ipAddress, userAgent, user.id);
        return res.status(401).json({
          success: false,
          error: 'Invalid email or password'
        });
      }

      // Check 2FA if enabled
      if (user.twoFactorEnabled) {
        if (!twoFactorCode) {
          return res.status(200).json({
            success: true,
            requiresTwoFactor: true,
            message: 'Two-factor authentication code required'
          });
        }

        const isValidToken = speakeasy.totp.verify({
          secret: user.twoFactorSecret,
          encoding: 'base32',
          token: twoFactorCode,
          window: 2 // Allow 30 seconds window
        });

        if (!isValidToken) {
          return res.status(401).json({
            success: false,
            error: 'Invalid two-factor authentication code'
          });
        }
      }

      // Update user activity
      user.lastLoginAt = new Date();
      user.loginAttempts = 0;
      user.lockedUntil = null;
      await user.save();

      // Generate tokens
      const token = user.generateAuthToken();
      const refreshToken = user.generateRefreshToken();

      // Create session
      await this.createUserSession(user.id, {
        token,
        refreshToken,
        deviceInfo,
        ipAddress,
        userAgent,
        rememberMe
      });

      // Send login notification
      await Notification.create({
        userId: user.id,
        type: 'login',
        title: 'New Login Detected',
        message: 'You have successfully logged in to your account.',
        data: {
          userId: user.id,
          loginTime: new Date(),
          deviceInfo,
          ipAddress
        }
      });

      // Track login analytics
      await this.trackUserEvent(user.id, 'user_login', {
        deviceInfo,
        ipAddress,
        userAgent,
        rememberMe
      });

      // Log successful login
      await AdminLog.create({
        action: 'USER_LOGIN',
        userId: user.id,
        details: `User logged in: ${user.email}`,
        ipAddress,
        userAgent
      });

      // Cache user data
      await setCache(`user:${user.id}`, user.toJSON(), rememberMe ? 86400 * 7 : 3600); // 7 days or 1 hour

      res.status(200).json({
        success: true,
        message: 'Login successful',
        data: {
          user: user.toJSON(),
          token,
          refreshToken,
          expiresIn: rememberMe ? '7d' : '1h'
        }
      });

    } catch (error) {
      logger.error('User login error:', error);
      res.status(500).json({
        success: false,
        error: 'Login failed. Please try again.'
      });
    }
  }

  /**
   * User Logout
   * POST /api/v1/auth/logout
   */
  async logout(req, res) {
    try {
      const { userId } = req.user;
      const { refreshToken } = req.body;

      // Invalidate session
      if (refreshToken) {
        await this.invalidateUserSession(userId, refreshToken);
      }

      // Clear user cache
      await deleteCache(`user:${userId}`);

      // Track logout analytics
      await this.trackUserEvent(userId, 'user_logout');

      res.status(200).json({
        success: true,
        message: 'Logout successful'
      });

    } catch (error) {
      logger.error('User logout error:', error);
      res.status(500).json({
        success: false,
        error: 'Logout failed. Please try again.'
      });
    }
  }

  /**
   * Refresh Token
   * POST /api/v1/auth/refresh
   */
  async refreshToken(req, res) {
    try {
      const { refreshToken } = req.body;

      if (!refreshToken) {
        return res.status(401).json({
          success: false,
          error: 'Refresh token is required'
        });
      }

      // Verify refresh token
      const decoded = jwt.verify(refreshToken, process.env.JWT_REFRESH_SECRET);

      // Check if session is still valid
      const sessionValid = await this.validateUserSession(decoded.id, refreshToken);

      if (!sessionValid) {
        return res.status(401).json({
          success: false,
          error: 'Invalid or expired refresh token'
        });
      }

      // Get user
      const user = await User.findByPk(decoded.id);

      if (!user || !user.isActive) {
        return res.status(401).json({
          success: false,
          error: 'User not found or inactive'
        });
      }

      // Generate new tokens
      const token = user.generateAuthToken();
      const newRefreshToken = user.generateRefreshToken();

      // Update session
      await this.updateUserSession(decoded.id, refreshToken, {
        token,
        refreshToken: newRefreshToken
      });

      res.status(200).json({
        success: true,
        data: {
          token,
          refreshToken: newRefreshToken,
          expiresIn: '1h'
        }
      });

    } catch (error) {
      logger.error('Token refresh error:', error);
      res.status(401).json({
        success: false,
        error: 'Invalid or expired refresh token'
      });
    }
  }

  /**
   * Forgot Password
   * POST /api/v1/auth/forgot-password
   */
  async forgotPassword(req, res) {
    try {
      const { email, captchaToken, ipAddress } = req.body;

      // Validate email
      if (!email) {
        return res.status(400).json({
          success: false,
          error: 'Email is required'
        });
      }

      // Verify CAPTCHA if provided
      if (captchaToken) {
        const captchaValid = await this.verifyCaptcha(captchaToken, ipAddress);
        if (!captchaValid) {
          return res.status(400).json({
            success: false,
            error: 'CAPTCHA verification failed'
          });
        }
      }

      // Find user
      const user = await User.findOne({
        where: { email: email.toLowerCase() }
      });

      if (!user) {
        // Don't reveal if user exists or not
        return res.status(200).json({
          success: true,
          message: 'If an account with that email exists, you will receive a password reset link.'
        });
      }

      // Check if reset was requested recently (rate limiting)
      const recentReset = await this.checkRecentPasswordReset(user.id);

      if (recentReset) {
        return res.status(429).json({
          success: false,
          error: 'Password reset link already sent recently. Please check your email or wait before requesting another link.'
        });
      }

      // Generate reset token
      const resetToken = user.generatePasswordResetToken();

      // Save reset token
      await user.save();

      // Send reset email
      await this.sendPasswordResetEmail(user.email, resetToken, user.firstName);

      // Track password reset request
      await this.trackUserEvent(user.id, 'password_reset_requested', {
        ipAddress,
        method: 'email'
      });

      res.status(200).json({
        success: true,
        message: 'Password reset link sent to your email address.'
      });

    } catch (error) {
      logger.error('Forgot password error:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to send password reset email. Please try again.'
      });
    }
  }

  /**
   * Reset Password
   * POST /api/v1/auth/reset-password
   */
  async resetPassword(req, res) {
    try {
      const { token, password, captchaToken, ipAddress } = req.body;

      // Validate required fields
      if (!token || !password) {
        return res.status(400).json({
          success: false,
          error: 'Token and password are required'
        });
      }

      // Validate password strength
      if (password.length < 8) {
        return res.status(400).json({
          success: false,
          error: 'Password must be at least 8 characters long'
        });
      }

      // Verify CAPTCHA if provided
      if (captchaToken) {
        const captchaValid = await this.verifyCaptcha(captchaToken, ipAddress);
        if (!captchaValid) {
          return res.status(400).json({
            success: false,
            error: 'CAPTCHA verification failed'
          });
        }
      }

      // Hash token for comparison
      const hashedToken = crypto
        .createHash('sha256')
        .update(token)
        .digest('hex');

      // Find user with valid reset token
      const user = await User.findOne({
        where: {
          passwordResetToken: hashedToken,
          passwordResetExpires: {
            [Op.gt]: new Date()
          }
        }
      });

      if (!user) {
        return res.status(400).json({
          success: false,
          error: 'Invalid or expired reset token'
        });
      }

      // Update password
      user.password = password;
      user.passwordResetToken = null;
      user.passwordResetExpires = null;
      user.passwordChangedAt = new Date();

      await user.save();

      // Invalidate all user sessions
      await this.invalidateAllUserSessions(user.id);

      // Send password change notification
      await Notification.create({
        userId: user.id,
        type: 'password_changed',
        title: 'Password Changed',
        message: 'Your password has been successfully changed.',
        data: {
          userId: user.id,
          changedAt: new Date()
        }
      });

      // Track password reset completion
      await this.trackUserEvent(user.id, 'password_reset_completed', {
        ipAddress,
        method: 'token'
      });

      // Log password reset
      await AdminLog.create({
        action: 'PASSWORD_RESET',
        userId: user.id,
        details: `Password reset completed for user: ${user.email}`,
        ipAddress
      });

      res.status(200).json({
        success: true,
        message: 'Password reset successful. Please log in with your new password.'
      });

    } catch (error) {
      logger.error('Reset password error:', error);
      res.status(500).json({
        success: false,
        error: 'Password reset failed. Please try again.'
      });
    }
  }

  /**
   * Change Password
   * POST /api/v1/auth/change-password
   */
  async changePassword(req, res) {
    try {
      const { currentPassword, newPassword, ipAddress } = req.body;
      const { userId } = req.user;

      // Validate required fields
      if (!currentPassword || !newPassword) {
        return res.status(400).json({
          success: false,
          error: 'Current password and new password are required'
        });
      }

      // Validate new password strength
      if (newPassword.length < 8) {
        return res.status(400).json({
          success: false,
          error: 'New password must be at least 8 characters long'
        });
      }

      // Get user
      const user = await User.findByPk(userId);

      if (!user) {
        return res.status(404).json({
          success: false,
          error: 'User not found'
        });
      }

      // Verify current password
      const isCurrentPasswordValid = await user.comparePassword(currentPassword);

      if (!isCurrentPasswordValid) {
        return res.status(400).json({
          success: false,
          error: 'Current password is incorrect'
        });
      }

      // Check if new password is different from current
      const isSamePassword = await user.comparePassword(newPassword);

      if (isSamePassword) {
        return res.status(400).json({
          success: false,
          error: 'New password must be different from current password'
        });
      }

      // Update password
      user.password = newPassword;
      user.passwordChangedAt = new Date();

      await user.save();

      // Invalidate all user sessions
      await this.invalidateAllUserSessions(userId);

      // Send password change notification
      await Notification.create({
        userId,
        type: 'password_changed',
        title: 'Password Changed',
        message: 'Your password has been successfully changed.',
        data: {
          userId,
          changedAt: new Date()
        }
      });

      // Track password change
      await this.trackUserEvent(userId, 'password_changed', {
        ipAddress,
        method: 'manual'
      });

      // Log password change
      await AdminLog.create({
        action: 'PASSWORD_CHANGED',
        userId,
        details: `Password changed for user: ${user.email}`,
        ipAddress
      });

      res.status(200).json({
        success: true,
        message: 'Password changed successfully. Please log in with your new password.'
      });

    } catch (error) {
      logger.error('Change password error:', error);
      res.status(500).json({
        success: false,
        error: 'Password change failed. Please try again.'
      });
    }
  }

  /**
   * Verify Email
   * POST /api/v1/auth/verify-email
   */
  async verifyEmail(req, res) {
    try {
      const { token, ipAddress } = req.body;

      if (!token) {
        return res.status(400).json({
          success: false,
          error: 'Verification token is required'
        });
      }

      // Hash token for comparison
      const hashedToken = crypto
        .createHash('sha256')
        .update(token)
        .digest('hex');

      // Find user with valid verification token
      const user = await User.findOne({
        where: {
          emailVerificationToken: hashedToken,
          emailVerificationExpires: {
            [Op.gt]: new Date()
          }
        }
      });

      if (!user) {
        return res.status(400).json({
          success: false,
          error: 'Invalid or expired verification token'
        });
      }

      // Update user verification status
      user.isVerified = true;
      user.emailVerifiedAt = new Date();
      user.emailVerificationToken = null;
      user.emailVerificationExpires = null;

      await user.save();

      // Send verification success notification
      await Notification.create({
        userId: user.id,
        type: 'email_verified',
        title: 'Email Verified',
        message: 'Your email address has been successfully verified.',
        data: {
          userId: user.id,
          verifiedAt: new Date()
        }
      });

      // Track email verification
      await this.trackUserEvent(user.id, 'email_verified', {
        ipAddress,
        method: 'token'
      });

      // Log email verification
      await AdminLog.create({
        action: 'EMAIL_VERIFIED',
        userId: user.id,
        details: `Email verified for user: ${user.email}`,
        ipAddress
      });

      res.status(200).json({
        success: true,
        message: 'Email verified successfully. You can now access all features.'
      });

    } catch (error) {
      logger.error('Email verification error:', error);
      res.status(500).json({
        success: false,
        error: 'Email verification failed. Please try again.'
      });
    }
  }

  /**
   * Resend Verification Email
   * POST /api/v1/auth/resend-verification
   */
  async resendVerification(req, res) {
    try {
      const { email, ipAddress } = req.body;

      if (!email) {
        return res.status(400).json({
          success: false,
          error: 'Email is required'
        });
      }

      // Find user
      const user = await User.findOne({
        where: { email: email.toLowerCase() }
      });

      if (!user) {
        return res.status(404).json({
          success: false,
          error: 'User not found'
        });
      }

      // Check if already verified
      if (user.isVerified) {
        return res.status(400).json({
          success: false,
          error: 'Email is already verified'
        });
      }

      // Check if verification was sent recently
      const recentVerification = await this.checkRecentEmailVerification(user.id);

      if (recentVerification) {
        return res.status(429).json({
          success: false,
          error: 'Verification email already sent recently. Please check your email or wait before requesting another verification.'
        });
      }

      // Generate new verification token
      const verificationToken = user.generateEmailVerificationToken();

      // Save verification token
      await user.save();

      // Send verification email
      await this.sendVerificationEmail(user.email, verificationToken, user.firstName);

      // Track verification email sent
      await this.trackUserEvent(user.id, 'verification_email_sent', {
        ipAddress,
        method: 'resend'
      });

      res.status(200).json({
        success: true,
        message: 'Verification email sent. Please check your inbox.'
      });

    } catch (error) {
      logger.error('Resend verification error:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to send verification email. Please try again.'
      });
    }
  }

  /**
   * Enable Two-Factor Authentication
   * POST /api/v1/auth/enable-2fa
   */
  async enableTwoFactor(req, res) {
    try {
      const { userId } = req.user;
      const { password } = req.body;

      // Verify password
      const user = await User.findByPk(userId);

      if (!user) {
        return res.status(404).json({
          success: false,
          error: 'User not found'
        });
      }

      const isPasswordValid = await user.comparePassword(password);

      if (!isPasswordValid) {
        return res.status(400).json({
          success: false,
          error: 'Password is incorrect'
        });
      }

      // Generate 2FA secret
      const secret = speakeasy.generateSecret({
        name: `Your App (${user.email})`,
        issuer: 'Your E-commerce Platform'
      });

      // Generate QR code
      const qrCodeUrl = await QRCode.toDataURL(secret.otpauth_url);

      // Temporarily store secret (will be saved after verification)
      await setCache(`2fa_setup:${userId}`, {
        secret: secret.base32,
        qrCodeUrl
      }, 600); // 10 minutes

      res.status(200).json({
        success: true,
        message: 'Two-factor authentication setup initiated',
        data: {
          qrCodeUrl,
          secret: secret.base32,
          manualEntryKey: secret.base32
        }
      });

    } catch (error) {
      logger.error('Enable 2FA error:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to enable two-factor authentication. Please try again.'
      });
    }
  }

  /**
   * Verify and Enable Two-Factor Authentication
   * POST /api/v1/auth/verify-2fa
   */
  async verifyTwoFactor(req, res) {
    try {
      const { userId } = req.user;
      const { code } = req.body;

      if (!code) {
        return res.status(400).json({
          success: false,
          error: 'Verification code is required'
        });
      }

      // Get temporary 2FA setup data
      const setupData = await getCache(`2fa_setup:${userId}`);

      if (!setupData) {
        return res.status(400).json({
          success: false,
          error: 'Two-factor authentication setup session expired. Please try again.'
        });
      }

      // Verify token
      const isValidToken = speakeasy.totp.verify({
        secret: setupData.secret,
        encoding: 'base32',
        token: code,
        window: 2 // Allow 30 seconds window
      });

      if (!isValidToken) {
        return res.status(400).json({
          success: false,
          error: 'Invalid verification code'
        });
      }

      // Update user with 2FA secret
      const user = await User.findByPk(userId);
      user.twoFactorEnabled = true;
      user.twoFactorSecret = setupData.secret;

      await user.save();

      // Clear temporary setup data
      await deleteCache(`2fa_setup:${userId}`);

      // Send 2FA enabled notification
      await Notification.create({
        userId,
        type: 'two_factor_enabled',
        title: 'Two-Factor Authentication Enabled',
        message: 'Two-factor authentication has been successfully enabled for your account.',
        data: {
          userId,
          enabledAt: new Date()
        }
      });

      // Track 2FA enabled
      await this.trackUserEvent(userId, 'two_factor_enabled');

      res.status(200).json({
        success: true,
        message: 'Two-factor authentication enabled successfully'
      });

    } catch (error) {
      logger.error('Verify 2FA error:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to enable two-factor authentication. Please try again.'
      });
    }
  }

  /**
   * Disable Two-Factor Authentication
   * POST /api/v1/auth/disable-2fa
   */
  async disableTwoFactor(req, res) {
    try {
      const { userId } = req.user;
      const { password, twoFactorCode } = req.body;

      // Get user
      const user = await User.findByPk(userId);

      if (!user) {
        return res.status(404).json({
          success: false,
          error: 'User not found'
        });
      }

      // Verify password
      const isPasswordValid = await user.comparePassword(password);

      if (!isPasswordValid) {
        return res.status(400).json({
          success: false,
          error: 'Password is incorrect'
        });
      }

      // Verify 2FA code if enabled
      if (user.twoFactorEnabled && twoFactorCode) {
        const isValidToken = speakeasy.totp.verify({
          secret: user.twoFactorSecret,
          encoding: 'base32',
          token: twoFactorCode,
          window: 2
        });

        if (!isValidToken) {
          return res.status(400).json({
            success: false,
            error: 'Invalid two-factor authentication code'
          });
        }
      }

      // Disable 2FA
      user.twoFactorEnabled = false;
      user.twoFactorSecret = null;

      await user.save();

      // Send 2FA disabled notification
      await Notification.create({
        userId,
        type: 'two_factor_disabled',
        title: 'Two-Factor Authentication Disabled',
        message: 'Two-factor authentication has been disabled for your account.',
        data: {
          userId,
          disabledAt: new Date()
        }
      });

      // Track 2FA disabled
      await this.trackUserEvent(userId, 'two_factor_disabled');

      res.status(200).json({
        success: true,
        message: 'Two-factor authentication disabled successfully'
      });

    } catch (error) {
      logger.error('Disable 2FA error:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to disable two-factor authentication. Please try again.'
      });
    }
  }

  // ========================================
  // USER PROFILE MANAGEMENT
  // ========================================

  /**
   * Get User Profile
   * GET /api/v1/users/profile
   */
  async getProfile(req, res) {
    try {
      const { userId } = req.user;

      // Check cache first
      const cachedUser = await getCache(`user:${userId}`);

      if (cachedUser) {
        return res.status(200).json({
          success: true,
          data: {
            user: cachedUser,
            fromCache: true
          }
        });
      }

      // Get user with full profile
      const user = await User.findByPk(userId, {
        include: [
          {
            model: Cart,
            as: 'cart'
          },
          {
            model: Address,
            as: 'addresses'
          },
          {
            model: PaymentMethod,
            as: 'paymentMethods'
          },
          {
            model: Wishlist,
            as: 'wishlist',
            include: ['product']
          }
        ]
      });

      if (!user) {
        return res.status(404).json({
          success: false,
          error: 'User not found'
        });
      }

      // Get additional profile data
      const profile = await user.getFullProfile();

      // Cache user data
      await setCache(`user:${userId}`, profile, 3600);

      res.status(200).json({
        success: true,
        data: {
          user: profile,
          fromCache: false
        }
      });

    } catch (error) {
      logger.error('Get profile error:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to retrieve profile. Please try again.'
      });
    }
  }

  /**
   * Update User Profile
   * PUT /api/v1/users/profile
   */
  async updateProfile(req, res) {
    try {
      const { userId } = req.user;
      const {
        firstName,
        lastName,
        phone,
        dateOfBirth,
        gender,
        avatar,
        preferences,
        metadata
      } = req.body;

      // Get user
      const user = await User.findByPk(userId);

      if (!user) {
        return res.status(404).json({
          success: false,
          error: 'User not found'
        });
      }

      // Update user fields
      if (firstName !== undefined) user.firstName = firstName;
      if (lastName !== undefined) user.lastName = lastName;
      if (phone !== undefined) user.phone = phone;
      if (dateOfBirth !== undefined) user.dateOfBirth = dateOfBirth;
      if (gender !== undefined) user.gender = gender;
      if (avatar !== undefined) user.avatar = avatar;
      if (preferences !== undefined) user.preferences = { ...user.preferences, ...preferences };
      if (metadata !== undefined) user.metadata = { ...user.metadata, ...metadata };

      await user.save();

      // Clear user cache
      await deleteCache(`user:${userId}`);

      // Send profile update notification
      await Notification.create({
        userId,
        type: 'profile_updated',
        title: 'Profile Updated',
        message: 'Your profile has been successfully updated.',
        data: {
          userId,
          updatedFields: Object.keys(req.body),
          updatedAt: new Date()
        }
      });

      // Track profile update
      await this.trackUserEvent(userId, 'profile_updated', {
        updatedFields: Object.keys(req.body)
      });

      res.status(200).json({
        success: true,
        message: 'Profile updated successfully',
        data: {
          user: user.toJSON()
        }
      });

    } catch (error) {
      logger.error('Update profile error:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to update profile. Please try again.'
      });
    }
  }

  /**
   * Delete User Account
   * DELETE /api/v1/users/account
   */
  async deleteAccount(req, res) {
    try {
      const { userId } = req.user;
      const { password, reason, feedback } = req.body;

      // Get user
      const user = await User.findByPk(userId);

      if (!user) {
        return res.status(404).json({
          success: false,
          error: 'User not found'
        });
      }

      // Verify password
      const isPasswordValid = await user.comparePassword(password);

      if (!isPasswordValid) {
        return res.status(400).json({
          success: false,
          error: 'Password is incorrect'
        });
      }

      // Soft delete user (mark as inactive)
      user.isActive = false;
      user.deletedAt = new Date();

      await user.save();

      // Invalidate all user sessions
      await this.invalidateAllUserSessions(userId);

      // Clear user cache
      await deleteCache(`user:${userId}`);

      // Send account deletion notification
      await Notification.create({
        userId,
        type: 'account_deleted',
        title: 'Account Deleted',
        message: 'Your account has been successfully deleted.',
        data: {
          userId,
          deletedAt: new Date(),
          reason,
          feedback
        }
      });

      // Track account deletion
      await this.trackUserEvent(userId, 'account_deleted', {
        reason,
        feedback
      });

      // Log account deletion
      await AdminLog.create({
        action: 'ACCOUNT_DELETED',
        userId,
        details: `User account deleted: ${user.email}`,
        ipAddress: req.ip,
        userAgent: req.get('User-Agent')
      });

      res.status(200).json({
        success: true,
        message: 'Account deleted successfully'
      });

    } catch (error) {
      logger.error('Delete account error:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to delete account. Please try again.'
      });
    }
  }

  /**
   * Get User Orders
   * GET /api/v1/users/orders
   */
  async getOrders(req, res) {
    try {
      const { userId } = req.user;
      const {
        page = 1,
        limit = 10,
        status,
        sortBy = 'createdAt',
        sortOrder = 'DESC'
      } = req.query;

      const whereClause = { userId };

      if (status) {
        whereClause.status = status;
      }

      const orders = await Order.findAndCountAll({
        where: whereClause,
        include: [
          {
            model: Vendor,
            as: 'vendor',
            attributes: ['id', 'storeName', 'storeLogo']
          },
          {
            model: OrderItem,
            as: 'items',
            include: ['product']
          },
          {
            model: Address,
            as: 'shippingAddress'
          }
        ],
        order: [[sortBy, sortOrder]],
        limit: parseInt(limit),
        offset: (page - 1) * limit
      });

      res.status(200).json({
        success: true,
        data: {
          orders: orders.rows,
          total: orders.count,
          page: parseInt(page),
          limit: parseInt(limit),
          totalPages: Math.ceil(orders.count / limit)
        }
      });

    } catch (error) {
      logger.error('Get orders error:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to retrieve orders. Please try again.'
      });
    }
  }

  /**
   * Get User Addresses
   * GET /api/v1/users/addresses
   */
  async getAddresses(req, res) {
    try {
      const { userId } = req.user;

      const addresses = await Address.findAll({
        where: { userId },
        order: [['isDefault', 'DESC'], ['createdAt', 'ASC']]
      });

      res.status(200).json({
        success: true,
        data: {
          addresses
        }
      });

    } catch (error) {
      logger.error('Get addresses error:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to retrieve addresses. Please try again.'
      });
    }
  }

  /**
   * Add User Address
   * POST /api/v1/users/addresses
   */
  async addAddress(req, res) {
    try {
      const { userId } = req.user;
      const addressData = req.body;

      // If this is the first address or marked as default, update others
      if (addressData.isDefault) {
        await Address.update(
          { isDefault: false },
          { where: { userId } }
        );
      }

      const address = await Address.create({
        ...addressData,
        userId
      });

      // Track address added
      await this.trackUserEvent(userId, 'address_added', {
        addressId: address.id,
        type: address.type
      });

      res.status(201).json({
        success: true,
        message: 'Address added successfully',
        data: {
          address
        }
      });

    } catch (error) {
      logger.error('Add address error:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to add address. Please try again.'
      });
    }
  }

  /**
   * Update User Address
   * PUT /api/v1/users/addresses/:id
   */
  async updateAddress(req, res) {
    try {
      const { userId } = req.user;
      const { id } = req.params;
      const addressData = req.body;

      const address = await Address.findOne({
        where: { id, userId }
      });

      if (!address) {
        return res.status(404).json({
          success: false,
          error: 'Address not found'
        });
      }

      // If setting as default, update others
      if (addressData.isDefault && !address.isDefault) {
        await Address.update(
          { isDefault: false },
          { where: { userId } }
        );
      }

      await address.update(addressData);

      // Track address updated
      await this.trackUserEvent(userId, 'address_updated', {
        addressId: address.id
      });

      res.status(200).json({
        success: true,
        message: 'Address updated successfully',
        data: {
          address
        }
      });

    } catch (error) {
      logger.error('Update address error:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to update address. Please try again.'
      });
    }
  }

  /**
   * Delete User Address
   * DELETE /api/v1/users/addresses/:id
   */
  async deleteAddress(req, res) {
    try {
      const { userId } = req.user;
      const { id } = req.params;

      const address = await Address.findOne({
        where: { id, userId }
      });

      if (!address) {
        return res.status(404).json({
          success: false,
          error: 'Address not found'
        });
      }

      await address.destroy();

      // Track address deleted
      await this.trackUserEvent(userId, 'address_deleted', {
        addressId: id,
        type: address.type
      });

      res.status(200).json({
        success: true,
        message: 'Address deleted successfully'
      });

    } catch (error) {
      logger.error('Delete address error:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to delete address. Please try again.'
      });
    }
  }

  /**
   * Get User Payment Methods
   * GET /api/v1/users/payment-methods
   */
  async getPaymentMethods(req, res) {
    try {
      const { userId } = req.user;

      const paymentMethods = await PaymentMethod.findAll({
        where: { userId },
        order: [['isDefault', 'DESC'], ['createdAt', 'ASC']]
      });

      res.status(200).json({
        success: true,
        data: {
          paymentMethods
        }
      });

    } catch (error) {
      logger.error('Get payment methods error:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to retrieve payment methods. Please try again.'
      });
    }
  }

  /**
   * Add User Payment Method
   * POST /api/v1/users/payment-methods
   */
  async addPaymentMethod(req, res) {
    try {
      const { userId } = req.user;
      const paymentData = req.body;

      // If this is the first payment method or marked as default, update others
      if (paymentData.isDefault) {
        await PaymentMethod.update(
          { isDefault: false },
          { where: { userId } }
        );
      }

      const paymentMethod = await PaymentMethod.create({
        ...paymentData,
        userId
      });

      // Track payment method added
      await this.trackUserEvent(userId, 'payment_method_added', {
        paymentMethodId: paymentMethod.id,
        type: paymentMethod.type
      });

      res.status(201).json({
        success: true,
        message: 'Payment method added successfully',
        data: {
          paymentMethod
        }
      });

    } catch (error) {
      logger.error('Add payment method error:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to add payment method. Please try again.'
      });
    }
  }

  /**
   * Update User Payment Method
   * PUT /api/v1/users/payment-methods/:id
   */
  async updatePaymentMethod(req, res) {
    try {
      const { userId } = req.user;
      const { id } = req.params;
      const paymentData = req.body;

      const paymentMethod = await PaymentMethod.findOne({
        where: { id, userId }
      });

      if (!paymentMethod) {
        return res.status(404).json({
          success: false,
          error: 'Payment method not found'
        });
      }

      // If setting as default, update others
      if (paymentData.isDefault && !paymentMethod.isDefault) {
        await PaymentMethod.update(
          { isDefault: false },
          { where: { userId } }
        );
      }

      await paymentMethod.update(paymentData);

      // Track payment method updated
      await this.trackUserEvent(userId, 'payment_method_updated', {
        paymentMethodId: paymentMethod.id
      });

      res.status(200).json({
        success: true,
        message: 'Payment method updated successfully',
        data: {
          paymentMethod
        }
      });

    } catch (error) {
      logger.error('Update payment method error:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to update payment method. Please try again.'
      });
    }
  }

  /**
   * Delete User Payment Method
   * DELETE /api/v1/users/payment-methods/:id
   */
  async deletePaymentMethod(req, res) {
    try {
      const { userId } = req.user;
      const { id } = req.params;

      const paymentMethod = await PaymentMethod.findOne({
        where: { id, userId }
      });

      if (!paymentMethod) {
        return res.status(404).json({
          success: false,
          error: 'Payment method not found'
        });
      }

      await paymentMethod.destroy();

      // Track payment method deleted
      await this.trackUserEvent(userId, 'payment_method_deleted', {
        paymentMethodId: id,
        type: paymentMethod.type
      });

      res.status(200).json({
        success: true,
        message: 'Payment method deleted successfully'
      });

    } catch (error) {
      logger.error('Delete payment method error:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to delete payment method. Please try again.'
      });
    }
  }

  /**
   * Get User Wishlist
   * GET /api/v1/users/wishlist
   */
  async getWishlist(req, res) {
    try {
      const { userId } = req.user;
      const {
        page = 1,
        limit = 20,
        sortBy = 'createdAt',
        sortOrder = 'DESC'
      } = req.query;

      const wishlist = await Wishlist.findAndCountAll({
        where: { userId },
        include: [{
          model: Product,
          as: 'product',
          include: [
            { model: Vendor, as: 'vendor' },
            { model: ProductImage, as: 'images', where: { isPrimary: true }, required: false }
          ]
        }],
        order: [[sortBy, sortOrder]],
        limit: parseInt(limit),
        offset: (page - 1) * limit
      });

      res.status(200).json({
        success: true,
        data: {
          wishlist: wishlist.rows,
          total: wishlist.count,
          page: parseInt(page),
          limit: parseInt(limit),
          totalPages: Math.ceil(wishlist.count / limit)
        }
      });

    } catch (error) {
      logger.error('Get wishlist error:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to retrieve wishlist. Please try again.'
      });
    }
  }

  /**
   * Add to Wishlist
   * POST /api/v1/users/wishlist
   */
  async addToWishlist(req, res) {
    try {
      const { userId } = req.user;
      const { productId } = req.body;

      if (!productId) {
        return res.status(400).json({
          success: false,
          error: 'Product ID is required'
        });
      }

      // Check if product exists
      const product = await Product.findByPk(productId);

      if (!product) {
        return res.status(404).json({
          success: false,
          error: 'Product not found'
        });
      }

      // Add to wishlist
      const [wishlistItem, created] = await Wishlist.findOrCreate({
        where: { userId, productId },
        defaults: { addedAt: new Date() }
      });

      if (!created) {
        return res.status(409).json({
          success: false,
          error: 'Product is already in your wishlist'
        });
      }

      // Track wishlist addition
      await this.trackUserEvent(userId, 'wishlist_item_added', {
        productId,
        productName: product.name
      });

      res.status(201).json({
        success: true,
        message: 'Product added to wishlist',
        data: {
          wishlistItem
        }
      });

    } catch (error) {
      logger.error('Add to wishlist error:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to add to wishlist. Please try again.'
      });
    }
  }

  /**
   * Remove from Wishlist
   * DELETE /api/v1/users/wishlist/:productId
   */
  async removeFromWishlist(req, res) {
    try {
      const { userId } = req.user;
      const { productId } = req.params;

      const deleted = await Wishlist.destroy({
        where: { userId, productId }
      });

      if (deleted === 0) {
        return res.status(404).json({
          success: false,
          error: 'Product not found in wishlist'
        });
      }

      // Track wishlist removal
      await this.trackUserEvent(userId, 'wishlist_item_removed', {
        productId
      });

      res.status(200).json({
        success: true,
        message: 'Product removed from wishlist'
      });

    } catch (error) {
      logger.error('Remove from wishlist error:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to remove from wishlist. Please try again.'
      });
    }
  }

  /**
   * Get User Reviews
   * GET /api/v1/users/reviews
   */
  async getReviews(req, res) {
    try {
      const { userId } = req.user;
      const {
        page = 1,
        limit = 10,
        sortBy = 'createdAt',
        sortOrder = 'DESC',
        rating,
        productId,
        status
      } = req.query;

      const whereClause = { userId };

      if (rating) {
        whereClause.rating = rating;
      }

      if (productId) {
        whereClause.productId = productId;
      }

      if (status) {
        whereClause.status = status;
      }

      const reviews = await Review.findAndCountAll({
        where: whereClause,
        include: [
          {
            model: Product,
            as: 'product',
            include: [Vendor]
          },
          {
            model: Order,
            as: 'order'
          }
        ],
        order: [[sortBy, sortOrder]],
        limit: parseInt(limit),
        offset: (page - 1) * limit
      });

      res.status(200).json({
        success: true,
        data: {
          reviews: reviews.rows,
          total: reviews.count,
          page: parseInt(page),
          limit: parseInt(limit),
          totalPages: Math.ceil(reviews.count / limit)
        }
      });

    } catch (error) {
      logger.error('Get reviews error:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to retrieve reviews. Please try again.'
      });
    }
  }

  /**
   * Get User Notifications
   * GET /api/v1/users/notifications
   */
  async getNotifications(req, res) {
    try {
      const { userId } = req.user;
      const {
        page = 1,
        limit = 20,
        unreadOnly = false,
        type,
        sortBy = 'createdAt',
        sortOrder = 'DESC'
      } = req.query;

      const whereClause = { userId };

      if (unreadOnly === 'true') {
        whereClause.isRead = false;
      }

      if (type) {
        whereClause.type = type;
      }

      const notifications = await Notification.findAndCountAll({
        where: whereClause,
        order: [[sortBy, sortOrder]],
        limit: parseInt(limit),
        offset: (page - 1) * limit
      });

      // Mark notifications as read if requested
      if (req.query.markAsRead === 'true') {
        await Notification.update(
          { isRead: true, readAt: new Date() },
          { where: { userId, isRead: false } }
        );
      }

      res.status(200).json({
        success: true,
        data: {
          notifications: notifications.rows,
          total: notifications.count,
          unreadCount: await Notification.count({
            where: { userId, isRead: false }
          }),
          page: parseInt(page),
          limit: parseInt(limit),
          totalPages: Math.ceil(notifications.count / limit)
        }
      });

    } catch (error) {
      logger.error('Get notifications error:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to retrieve notifications. Please try again.'
      });
    }
  }

  /**
   * Mark Notifications as Read
   * PUT /api/v1/users/notifications/mark-read
   */
  async markNotificationsRead(req, res) {
    try {
      const { userId } = req.user;
      const { notificationIds } = req.body;

      if (!notificationIds || !Array.isArray(notificationIds)) {
        return res.status(400).json({
          success: false,
          error: 'Notification IDs array is required'
        });
      }

      await Notification.update(
        { isRead: true, readAt: new Date() },
        { where: { id: notificationIds, userId } }
      );

      res.status(200).json({
        success: true,
        message: 'Notifications marked as read'
      });

    } catch (error) {
      logger.error('Mark notifications read error:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to mark notifications as read. Please try again.'
      });
    }
  }

  /**
   * Delete Notification
   * DELETE /api/v1/users/notifications/:id
   */
  async deleteNotification(req, res) {
    try {
      const { userId } = req.user;
      const { id } = req.params;

      const notification = await Notification.findOne({
        where: { id, userId }
      });

      if (!notification) {
        return res.status(404).json({
          success: false,
          error: 'Notification not found'
        });
      }

      await notification.destroy();

      res.status(200).json({
        success: true,
        message: 'Notification deleted successfully'
      });

    } catch (error) {
      logger.error('Delete notification error:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to delete notification. Please try again.'
      });
    }
  }

  /**
   * Get User Statistics
   * GET /api/v1/users/stats
   */
  async getStats(req, res) {
    try {
      const { userId } = req.user;

      const user = await User.findByPk(userId);

      if (!user) {
        return res.status(404).json({
          success: false,
          error: 'User not found'
        });
      }

      const stats = await user.getUserStats();

      res.status(200).json({
        success: true,
        data: {
          stats
        }
      });

    } catch (error) {
      logger.error('Get user stats error:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to retrieve user statistics. Please try again.'
      });
    }
  }

  /**
   * Get User Preferences
   * GET /api/v1/users/preferences
   */
  async getPreferences(req, res) {
    try {
      const { userId } = req.user;

      const user = await User.findByPk(userId);

      if (!user) {
        return res.status(404).json({
          success: false,
          error: 'User not found'
        });
      }

      const preferences = await user.getUserPreferences();

      res.status(200).json({
        success: true,
        data: {
          preferences
        }
      });

    } catch (error) {
      logger.error('Get preferences error:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to retrieve preferences. Please try again.'
      });
    }
  }

  /**
   * Update User Preferences
   * PUT /api/v1/users/preferences
   */
  async updatePreferences(req, res) {
    try {
      const { userId } = req.user;
      const preferences = req.body;

      const user = await User.findByPk(userId);

      if (!user) {
        return res.status(404).json({
          success: false,
          error: 'User not found'
        });
      }

      user.preferences = { ...user.preferences, ...preferences };

      await user.save();

      // Clear user cache
      await deleteCache(`user:${userId}`);

      // Track preferences update
      await this.trackUserEvent(userId, 'preferences_updated', {
        updatedPreferences: Object.keys(preferences)
      });

      res.status(200).json({
        success: true,
        message: 'Preferences updated successfully',
        data: {
          preferences: user.preferences
        }
      });

    } catch (error) {
      logger.error('Update preferences error:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to update preferences. Please try again.'
      });
    }
  }

  /**
   * Get User Recent Activity
   * GET /api/v1/users/activity
   */
  async getRecentActivity(req, res) {
    try {
      const { userId } = req.user;
      const { limit = 10 } = req.query;

      const user = await User.findByPk(userId);

      if (!user) {
        return res.status(404).json({
          success: false,
          error: 'User not found'
        });
      }

      const activity = await user.getRecentActivity(parseInt(limit));

      res.status(200).json({
        success: true,
        data: {
          activity
        }
      });

    } catch (error) {
      logger.error('Get recent activity error:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to retrieve recent activity. Please try again.'
      });
    }
  }

  /**
   * Get User Recommendations
   * GET /api/v1/users/recommendations
   */
  async getRecommendations(req, res) {
    try {
      const { userId } = req.user;
      const { limit = 5 } = req.query;

      const user = await User.findByPk(userId);

      if (!user) {
        return res.status(404).json({
          success: false,
          error: 'User not found'
        });
      }

      const recommendations = await user.getRecommendations(parseInt(limit));

      res.status(200).json({
        success: true,
        data: {
          recommendations
        }
      });

    } catch (error) {
      logger.error('Get recommendations error:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to retrieve recommendations. Please try again.'
      });
    }
  }

  // ========================================
  // SOCIAL AUTHENTICATION
  // ========================================

  /**
   * Social Login (Google, Facebook, etc.)
   * POST /api/v1/auth/social/:provider
   */
  async socialLogin(req, res) {
    try {
      const { provider } = req.params;
      const {
        accessToken,
        profile,
        deviceInfo,
        ipAddress,
        userAgent
      } = req.body;

      // Validate provider
      const validProviders = ['google', 'facebook', 'apple', 'github'];
      if (!validProviders.includes(provider)) {
        return res.status(400).json({
          success: false,
          error: 'Invalid social provider'
        });
      }

      // Find or create social account
      let socialAccount = await SocialAccount.findOne({
        where: {
          provider,
          providerId: profile.id
        },
        include: [{
          model: User,
          as: 'user'
        }]
      });

      let user;

      if (socialAccount) {
        // Existing social account
        user = socialAccount.user;

        // Check if account is active
        if (!user.isActive) {
          return res.status(403).json({
            success: false,
            error: 'Account has been deactivated. Please contact support.'
          });
        }

        // Update social account data
        socialAccount.accessToken = accessToken;
        socialAccount.profileData = profile;
        socialAccount.lastLoginAt = new Date();

        await socialAccount.save();

      } else {
        // Create new social account
        user = await User.create({
          email: profile.email,
          firstName: profile.firstName,
          lastName: profile.lastName,
          avatar: profile.avatar,
          isVerified: true, // Social accounts are pre-verified
          emailVerifiedAt: new Date(),
          preferences: {
            emailNotifications: true,
            smsNotifications: false,
            pushNotifications: true,
            marketingEmails: false,
            language: 'en',
            currency: 'USD',
            timezone: 'UTC',
            theme: 'light'
          },
          metadata: {
            registrationSource: 'social',
            socialProvider: provider,
            registrationDate: new Date(),
            deviceInfo,
            ipAddress,
            userAgent
          }
        });

        // Create social account
        socialAccount = await SocialAccount.create({
          userId: user.id,
          provider,
          providerId: profile.id,
          accessToken,
          profileData: profile
        });

        // Create default cart
        await Cart.create({ userId: user.id });

        // Send welcome notification
        await Notification.create({
          userId: user.id,
          type: 'welcome_social',
          title: 'Welcome to Our Platform!',
          message: `Welcome! You've successfully signed up with ${provider}.`,
          data: {
            userId: user.id,
            provider,
            email: user.email
          }
        });
      }

      // Update user activity
      user.lastLoginAt = new Date();
      await user.save();

      // Generate tokens
      const token = user.generateAuthToken();
      const refreshToken = user.generateRefreshToken();

      // Create session
      await this.createUserSession(user.id, {
        token,
        refreshToken,
        deviceInfo,
        ipAddress,
        userAgent,
        socialLogin: true,
        provider
      });

      // Track social login
      await this.trackUserEvent(user.id, 'social_login', {
        provider,
        deviceInfo,
        ipAddress,
        userAgent
      });

      // Log social login
      await AdminLog.create({
        action: 'SOCIAL_LOGIN',
        userId: user.id,
        details: `User logged in with ${provider}: ${user.email}`,
        ipAddress,
        userAgent
      });

      // Cache user data
      await setCache(`user:${user.id}`, user.toJSON(), 3600);

      res.status(200).json({
        success: true,
        message: 'Social login successful',
        data: {
          user: user.toJSON(),
          token,
          refreshToken,
          isNewUser: !socialAccount.createdAt,
          expiresIn: '1h'
        }
      });

    } catch (error) {
      logger.error('Social login error:', error);
      res.status(500).json({
        success: false,
        error: 'Social login failed. Please try again.'
      });
    }
  }

  /**
   * Link Social Account
   * POST /api/v1/auth/social/link
   */
  async linkSocialAccount(req, res) {
    try {
      const { userId } = req.user;
      const { provider, accessToken, profile } = req.body;

      // Validate provider
      const validProviders = ['google', 'facebook', 'apple', 'github'];
      if (!validProviders.includes(provider)) {
        return res.status(400).json({
          success: false,
          error: 'Invalid social provider'
        });
      }

      // Check if social account already exists
      const existingAccount = await SocialAccount.findOne({
        where: {
          provider,
          providerId: profile.id
        }
      });

      if (existingAccount) {
        return res.status(409).json({
          success: false,
          error: 'This social account is already linked to another user'
        });
      }

      // Check if user already has this provider linked
      const existingUserAccount = await SocialAccount.findOne({
        where: {
          userId,
          provider
        }
      });

      if (existingUserAccount) {
        return res.status(409).json({
          success: false,
          error: 'This social provider is already linked to your account'
        });
      }

      // Create social account
      const socialAccount = await SocialAccount.create({
        userId,
        provider,
        providerId: profile.id,
        accessToken,
        profileData: profile
      });

      // Track social account linked
      await this.trackUserEvent(userId, 'social_account_linked', {
        provider
      });

      res.status(201).json({
        success: true,
        message: 'Social account linked successfully',
        data: {
          socialAccount
        }
      });

    } catch (error) {
      logger.error('Link social account error:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to link social account. Please try again.'
      });
    }
  }

  /**
   * Unlink Social Account
   * DELETE /api/v1/auth/social/:provider
   */
  async unlinkSocialAccount(req, res) {
    try {
      const { userId } = req.user;
      const { provider } = req.params;

      const socialAccount = await SocialAccount.findOne({
        where: { userId, provider }
      });

      if (!socialAccount) {
        return res.status(404).json({
          success: false,
          error: 'Social account not found'
        });
      }

      await socialAccount.destroy();

      // Track social account unlinked
      await this.trackUserEvent(userId, 'social_account_unlinked', {
        provider
      });

      res.status(200).json({
        success: true,
        message: 'Social account unlinked successfully'
      });

    } catch (error) {
      logger.error('Unlink social account error:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to unlink social account. Please try again.'
      });
    }
  }

  // ========================================
  // UTILITY METHODS
  // ========================================

  /**
   * Verify CAPTCHA
   */
  async verifyCaptcha(token, ipAddress) {
    try {
      // This would integrate with your CAPTCHA service (reCAPTCHA, hCaptcha, etc.)
      // For now, return true for testing
      return true;
    } catch (error) {
      logger.error('CAPTCHA verification error:', error);
      return false;
    }
  }

  /**
   * Send Verification Email
   */
  async sendVerificationEmail(email, token, firstName) {
    try {
      const verificationUrl = `${process.env.FRONTEND_URL}/verify-email?token=${token}`;

      const mailOptions = {
        from: process.env.SMTP_USER,
        to: email,
        subject: 'Verify Your Email Address',
        html: `
          <h2>Welcome ${firstName}!</h2>
          <p>Please verify your email address by clicking the link below:</p>
          <a href="${verificationUrl}" style="background: #007bff; color: white; padding: 10px 20px; text-decoration: none; border-radius: 5px;">Verify Email</a>
          <p>If you didn't create an account, you can safely ignore this email.</p>
          <p>This link will expire in 24 hours.</p>
        `
      };

      await emailTransporter.sendMail(mailOptions);
    } catch (error) {
      logger.error('Send verification email error:', error);
      throw error;
    }
  }

  /**
   * Send Password Reset Email
   */
  async sendPasswordResetEmail(email, token, firstName) {
    try {
      const resetUrl = `${process.env.FRONTEND_URL}/reset-password?token=${token}`;

      const mailOptions = {
        from: process.env.SMTP_USER,
        to: email,
        subject: 'Password Reset Request',
        html: `
          <h2>Hi ${firstName}!</h2>
          <p>You requested a password reset for your account.</p>
          <p>Click the link below to reset your password:</p>
          <a href="${resetUrl}" style="background: #dc3545; color: white; padding: 10px 20px; text-decoration: none; border-radius: 5px;">Reset Password</a>
          <p>If you didn't request this reset, you can safely ignore this email.</p>
          <p>This link will expire in 10 minutes.</p>
        `
      };

      await emailTransporter.sendMail(mailOptions);
    } catch (error) {
      logger.error('Send password reset email error:', error);
      throw error;
    }
  }

  /**
   * Track Failed Login
   */
  async trackFailedLogin(email, ipAddress, userAgent, userId = null) {
    try {
      // Increment failed login counter for IP
      const ipKey = `failed_logins:${ipAddress}`;
      const attempts = await incrementCounter(ipKey, 3600); // 1 hour window

      // If too many failed attempts from IP, block temporarily
      if (attempts >= 5) {
        await setCache(`blocked_ip:${ipAddress}`, true, 3600); // Block for 1 hour
      }

      // If user ID is provided, increment user-specific counter
      if (userId) {
        const userKey = `failed_logins:user:${userId}`;
        const userAttempts = await incrementCounter(userKey, 900); // 15 minutes window

        // Update user login attempts
        const user = await User.findByPk(userId);
        if (user) {
          user.loginAttempts = userAttempts;

          if (userAttempts >= 5) {
            user.lockedUntil = new Date(Date.now() + 15 * 60 * 1000); // Lock for 15 minutes
          }

          await user.save();
        }
      }

      // Log failed login attempt
      await AdminLog.create({
        action: 'FAILED_LOGIN',
        userId,
        details: `Failed login attempt for email: ${email}`,
        ipAddress,
        userAgent
      });

    } catch (error) {
      logger.error('Track failed login error:', error);
    }
  }

  /**
   * Check Recent Password Reset
   */
  async checkRecentPasswordReset(userId) {
    try {
      const key = `password_reset:${userId}`;
      const lastReset = await getCache(key);

      if (lastReset) {
        const timeSinceReset = Date.now() - lastReset;
        const fiveMinutes = 5 * 60 * 1000;

        if (timeSinceReset < fiveMinutes) {
          return true;
        }
      }

      await setCache(key, Date.now(), 300); // Cache for 5 minutes
      return false;

    } catch (error) {
      logger.error('Check recent password reset error:', error);
      return false;
    }
  }

  /**
   * Check Recent Email Verification
   */
  async checkRecentEmailVerification(userId) {
    try {
      const key = `email_verification:${userId}`;
      const lastVerification = await getCache(key);

      if (lastVerification) {
        const timeSinceVerification = Date.now() - lastVerification;
        const fiveMinutes = 5 * 60 * 1000;

        if (timeSinceVerification < fiveMinutes) {
          return true;
        }
      }

      await setCache(key, Date.now(), 300); // Cache for 5 minutes
      return false;

    } catch (error) {
      logger.error('Check recent email verification error:', error);
      return false;
    }
  }

  /**
   * Create User Session
   */
  async createUserSession(userId, sessionData) {
    try {
      const sessionId = uuidv4();
      const sessionKey = `session:${userId}:${sessionId}`;

      await setCache(sessionKey, {
        ...sessionData,
        userId,
        sessionId,
        createdAt: new Date()
      }, sessionData.rememberMe ? 86400 * 7 : 3600);

      return sessionId;

    } catch (error) {
      logger.error('Create user session error:', error);
      throw error;
    }
  }

  /**
   * Validate User Session
   */
  async validateUserSession(userId, refreshToken) {
    try {
      // Verify refresh token
      const decoded = jwt.verify(refreshToken, process.env.JWT_REFRESH_SECRET);

      if (decoded.id !== userId) {
        return false;
      }

      return true;

    } catch (error) {
      logger.error('Validate user session error:', error);
      return false;
    }
  }

  /**
   * Update User Session
   */
  async updateUserSession(userId, oldRefreshToken, newSessionData) {
    try {
      // Invalidate old session
      await this.invalidateUserSession(userId, oldRefreshToken);

      // Create new session
      return await this.createUserSession(userId, newSessionData);

    } catch (error) {
      logger.error('Update user session error:', error);
      throw error;
    }
  }

  /**
   * Invalidate User Session
   */
  async invalidateUserSession(userId, refreshToken) {
    try {
      // In a more sophisticated implementation, you'd track active sessions
      // and invalidate specific ones. For now, we'll just clear user cache.
      await deleteCache(`user:${userId}`);

    } catch (error) {
      logger.error('Invalidate user session error:', error);
    }
  }

  /**
   * Invalidate All User Sessions
   */
  async invalidateAllUserSessions(userId) {
    try {
      await deleteCache(`user:${userId}`);

      // In a more sophisticated implementation, you'd clear all active sessions
      // from Redis or database

    } catch (error) {
      logger.error('Invalidate all user sessions error:', error);
    }
  }

  /**
   * Track User Event
   */
  async trackUserEvent(userId, event, data = {}) {
    try {
      // This would integrate with your analytics service
      // For now, we'll just log the event
      logger.info(`User event: ${event}`, { userId, ...data });

      // You could also store in database for analytics
      // await UserAnalytics.create({
      //   userId,
      //   event,
      //   data,
      //   createdAt: new Date()
      // });

    } catch (error) {
      logger.error('Track user event error:', error);
    }
  }
}

module.exports = new UserController();
